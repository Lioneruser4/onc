import type { Socket } from 'socket.io-client';

interface PeerAudioNode {
  pc: RTCPeerConnection;
  source: MediaStreamAudioSourceNode | null;
  filter: BiquadFilterNode | null;
  gain: GainNode | null;
  audioEl: HTMLAudioElement;
  useElement: boolean;
}

export interface RemoteSpeakerInfo {
  socketId: string;
  x: number;
  y: number;
  z: number;
}

const ICE_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }],
};

const FULL_VOL_DIST = 7.5;
const MAX_HEAR_DIST = 36.0;

export class ProximityVoiceManager {
  private socket: Socket | null = null;
  private localStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private peers = new Map<string, PeerAudioNode>();
  private enabled = false;
  private muted = true;

  public attachSocket(socket: Socket): void {
    this.socket = socket;
    socket.on('voice:signal', (payload: { fromSocketId: string; data: unknown }) => {
      void this.handleSignal(payload.fromSocketId, payload.data as Record<string, unknown>);
    });
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public async toggleMic(): Promise<boolean> {
    if (!this.enabled) {
      const ok = await this.enable();
      if (!ok) return false;
      this.muted = false;
      // Peers created while listening have no mic track. Rebuild them so the mic is sent.
      Array.from(this.peers.keys()).forEach((id) => this.removePeer(id));
      return true;
    }
    this.muted = !this.muted;
    this.localStream?.getAudioTracks().forEach((t) => {
      t.enabled = !this.muted;
    });
    return !this.muted;
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx) {
      const AudioContextCtor =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioContextCtor();
    }
    return this.audioCtx;
  }

  public async resumeAudio(): Promise<void> {
    if (this.audioCtx?.state !== 'suspended') return;
    try {
      await this.audioCtx.resume();
    } catch (err) {
      console.error('Could not resume voice playback.', err);
    }
  }

  private async enable(): Promise<boolean> {
    try {
      const audioCtx = this.ensureAudioContext();
      if (audioCtx.state === 'suspended') await audioCtx.resume();
      this.localStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.enabled = true;
      this.muted = false;
      return true;
    } catch {
      return false;
    }
  }

  private ensurePeer(targetSocketId: string): PeerAudioNode {
    const existing = this.peers.get(targetSocketId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(ICE_CONFIG);
    const audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.setAttribute('playsinline', 'true');
    audioEl.muted = false;

    const node: PeerAudioNode = {
      pc,
      source: null,
      filter: null,
      gain: null,
      audioEl,
      useElement: false,
    };

    if (this.localStream) {
      this.localStream.getTracks().forEach((track) => pc.addTrack(track, this.localStream!));
    }

    pc.onicecandidate = (e) => {
      if (e.candidate && this.socket) {
        this.socket.emit('voice:signal', {
          targetSocketId,
          data: { candidate: e.candidate },
        });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (!stream) return;
      audioEl.srcObject = stream;
      let routed = false;
      try {
        const audioCtx = this.ensureAudioContext();
        if (audioCtx.state === 'suspended') void audioCtx.resume().catch(() => {});
        const source = audioCtx.createMediaStreamSource(stream);
        const filter = audioCtx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = 18000;
        filter.Q.value = 0.7;

        const gain = audioCtx.createGain();
        gain.gain.value = 0;

        source.connect(filter);
        filter.connect(gain);
        gain.connect(audioCtx.destination);
        audioEl.volume = 0;

        node.source = source;
        node.filter = filter;
        node.gain = gain;
        routed = true;
      } catch {
        // Fall through to direct element volume control (still distance-scaled)
      }
      if (!routed) {
        // PC browsers may reject MediaStreamSource: still apply distance volume on the element
        node.useElement = true;
        audioEl.volume = 0;
        void audioEl.play?.().catch(() => {});
      }
    };

    this.peers.set(targetSocketId, node);
    return node;
  }

  public async connectToPeer(targetSocketId: string): Promise<void> {
    if (!this.enabled || !this.socket || this.peers.has(targetSocketId)) return;
    const node = this.ensurePeer(targetSocketId);
    try {
      const offer = await node.pc.createOffer();
      await node.pc.setLocalDescription(offer);
      this.socket.emit('voice:signal', {
        targetSocketId,
        data: { sdp: node.pc.localDescription },
      });
    } catch {
      // Ignore transient signaling errors
    }
  }

  private async handleSignal(fromSocketId: string, data: Record<string, unknown>): Promise<void> {
    if (!data) return;
    if (!this.audioCtx) {
      try {
        this.ensureAudioContext();
      } catch (err) {
        console.error('Could not initialize voice audio.', err);
        return;
      }
    }
    const node = this.ensurePeer(fromSocketId);
    try {
      if (data.sdp) {
        const sdp = data.sdp as RTCSessionDescriptionInit;
        await node.pc.setRemoteDescription(new RTCSessionDescription(sdp));
        if (sdp.type === 'offer') {
          const answer = await node.pc.createAnswer();
          await node.pc.setLocalDescription(answer);
          this.socket?.emit('voice:signal', {
            targetSocketId: fromSocketId,
            data: { sdp: node.pc.localDescription },
          });
        }
      } else if (data.candidate) {
        await node.pc.addIceCandidate(new RTCIceCandidate(data.candidate as RTCIceCandidateInit));
      }
    } catch {
      // Ignore mismatched signaling candidates
    }
  }

  public removePeer(socketId: string): void {
    const node = this.peers.get(socketId);
    if (!node) return;
    try {
      node.source?.disconnect();
      node.filter?.disconnect();
      node.gain?.disconnect();
      node.pc.close();
      node.audioEl.srcObject = null;
    } catch {
      // Ignore cleanup errors
    }
    this.peers.delete(socketId);
  }

  // Real proximity volume fade + house wall lowpass muffling
  public updateSpatialAudio(
    listener: { x: number; y: number; z: number },
    speakers: RemoteSpeakerInfo[],
    countWallsBetween: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => number,
  ): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    const now = this.audioCtx ? this.audioCtx.currentTime : 0;

    for (const s of speakers) {
      const node = this.peers.get(s.socketId);
      if (!node) continue;
      const hasPipeline = Boolean(node.gain && node.filter);
      if (!hasPipeline && !node.useElement) continue;

      const dist = Math.hypot(s.x - listener.x, s.y - listener.y, s.z - listener.z);
      if (dist >= MAX_HEAR_DIST) {
        if (node.gain) node.gain.gain.setTargetAtTime(0, now, 0.08);
        if (node.useElement) node.audioEl.volume = 0;
        continue;
      }

      let vol = 1;
      if (dist > FULL_VOL_DIST) {
        vol = 1 - (dist - FULL_VOL_DIST) / (MAX_HEAR_DIST - FULL_VOL_DIST);
        vol = vol * vol; // smooth inverse-like rolloff
      }

      // Sound isolation: muffle voices passing through solid house walls/roofs
      const walls = countWallsBetween(listener.x, listener.y, listener.z, s.x, s.y, s.z);
      let cutoff = 18000;
      if (walls === 1) {
        cutoff = 1100;
        vol *= 0.6;
      } else if (walls === 2) {
        cutoff = 680;
        vol *= 0.36;
      } else if (walls >= 3) {
        cutoff = 420;
        vol *= 0.2;
      }

      const clamped = Math.max(0, Math.min(1, vol));
      if (hasPipeline && node.gain && node.filter) {
        node.filter.frequency.setTargetAtTime(cutoff, now, 0.1);
        node.gain.gain.setTargetAtTime(clamped, now, 0.08);
        if (node.useElement) node.audioEl.volume = 0;
      } else if (node.useElement) {
        node.audioEl.volume = clamped;
        if (clamped > 0 && node.audioEl.paused) void node.audioEl.play().catch(() => {});
      }
    }
  }

  public dispose(): void {
    this.peers.forEach((_v, k) => this.removePeer(k));
    this.localStream?.getTracks().forEach((t) => t.stop());
    this.localStream = null;
    void this.audioCtx?.close();
    this.audioCtx = null;
  }
}
