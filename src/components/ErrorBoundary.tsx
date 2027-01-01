import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message || 'Gözlənilməz xəta baş verdi.' };
  }

  componentDidCatch(error: Error): void {
    console.error('UI ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="w-full h-dvh flex items-center justify-center bg-[#151a22] text-white p-6">
          <div className="mc-panel max-w-md w-full rounded-xl p-6 text-center space-y-4">
            <h1 className="font-pixel text-lg text-yellow-400">XƏTA</h1>
            <p className="text-sm text-white/80 break-words">{this.state.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mc-btn px-5 py-2.5 rounded-lg text-sm font-semibold text-yellow-300 cursor-pointer"
            >
              Yenidən Yüklə
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
