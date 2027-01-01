export type LangCode = 'az' | 'tr' | 'ru' | 'en';

export interface Translations {
  joinWorld: string;
  playSubtitle: string;
  blocks: string;
  all: string;
  houseBlocks: string;
  lights: string;
  clans: string;
  chat: string;
  outfit: string;
  settings: string;
  language: string;
  playerName: string;
  save: string;
  controlMode: string;
  joystick: string;
  buttons: string;
  sensitivity: string;
  buttonSize: string;
  joystickSize: string;
  opacity: string;
  renderDistance: string;
  editHud: string;
  done: string;
  reset: string;
  dragHint: string;
  returnHome: string;
  returnBed: string;
  returningBed: string;
  returnBedHint: string;
  returnBedCancelled: string;
  saveBed: string;
  savingBed: string;
  bedSaved: string;
  hitHint: string;
  breakLabel: string;
  placeLabel: string;
  jumpLabel: string;
  killedMsg: string;
  fruitHealed: string;
  hpFull: string;
  respawned: string;
  micOn: string;
  micOff: string;
  raidTitle: string;
  raidBed: string;
  raidHouse: string;
  understood: string;
  rotateHint: string;
  fullscreenLandscape: string;
  freeInfinite: string;
  activeSlot: string;
  thirdPersonOn: string;
  firstPersonOn: string;
  sendPlaceholder: string;
  noMessages: string;
  globalChat: string;
  createClan: string;
  create: string;
  join: string;
  leave: string;
  yourClan: string;
  noClans: string;
  owner: string;
  members: string;
  shirt: string;
  pants: string;
  shoes: string;
  hair: string;
  skin: string;
  saveClose: string;
  outfitSaved: string;
  hitPlayer: string;
  damagedBy: string;
  diedLobby: string;
  inventory: string;
}

const DICTS: Record<LangCode, Translations> = {
  az: {
    joinWorld: 'Dünyaya Qoşul',
    playSubtitle: 'Açıq 3D dünya • İnşaat, klanlar və səsli söhbət',
    blocks: 'Bloklar',
    all: 'Hamısı',
    houseBlocks: 'Ev Blokları',
    lights: 'İşıqlar',
    clans: 'Klanlar',
    chat: 'Çat',
    outfit: 'Geyim',
    settings: 'Tənzimləmələr',
    language: 'Dil',
    playerName: 'Oyunçu Adı',
    save: 'Saxla',
    controlMode: 'Hərəkət Növü',
    joystick: 'Joystick',
    buttons: 'Ox Düymələri',
    sensitivity: 'Baxış Həssaslığı',
    buttonSize: 'Düymə Ölçüsü',
    joystickSize: 'Joystick Ölçüsü',
    opacity: 'Şəffaflıq',
    renderDistance: 'Görünüş Məsafəsi (FPS)',
    editHud: 'Düymələrin Yerini Dəyiş',
    done: 'Bitir',
    reset: 'Sıfırla',
    dragHint: 'Düymələri sürüşdürərək yerini dəyiş',
    returnHome: 'Başlanğıca Qayıt',
    returnBed: 'Yatağıma Qayıt',
    returningBed: 'Yatağıma qayıdıram...',
    returnBedHint: 'Hasar alsan dayanacaq',
    returnBedCancelled: 'Hasar aldın! Yatağa qayıtma dayandı.',
    saveBed: 'Yataqda Save Et (3 san)',
    savingBed: 'Yataq qeyd edilir...',
    bedSaved: 'Yataq yadda saxlanıldı!',
    hitHint: 'Balta zərbəsi',
    breakLabel: 'QIR',
    placeLabel: 'QOY',
    jumpLabel: 'TULLAN',
    killedMsg: 'öldürüldü!',
    fruitHealed: '+20 Can (Meyvə)',
    hpFull: 'Canın tamdır (100)',
    respawned: 'Yenidən doğuldun!',
    micOn: 'Mikrofon: Açıq',
    micOff: 'Mikrofon: Bağlı',
    raidTitle: 'EV / YATAQ HÜCUMU!',
    raidBed: 'yatağını dağıtdı!',
    raidHouse: 'evinin bloklarına zərər verdi',
    understood: 'Başa Düşdüm',
    rotateHint: 'Daha rahat oyun üçün telefonu yana çevirin',
    fullscreenLandscape: 'Tam ekran / Yatay ekran',
    freeInfinite: 'Hamısı pulsuz və sonsuzdur',
    activeSlot: 'aktiv xana',
    thirdPersonOn: '3-cü Şəxs',
    firstPersonOn: '1-ci Şəxs',
    sendPlaceholder: 'Mesaj yaz...',
    noMessages: 'Hələ mesaj yoxdur.',
    globalChat: 'Ümumi Çat',
    createClan: 'Yeni Klan Yarat',
    create: 'Yarat',
    join: 'Qoşul',
    leave: 'Çıx',
    yourClan: 'Sizin Klanınız',
    noClans: 'Hələ klan yoxdur.',
    owner: 'Sahibi',
    members: 'üzv',
    shirt: 'Köynək',
    pants: 'Şalvar',
    shoes: 'Ayaqqabı',
    hair: 'Saç',
    skin: 'Dəri',
    saveClose: 'Yadda Saxla və Bağla',
    outfitSaved: 'Geyim rəngi saxlanıldı',
    hitPlayer: 'Vurdun! (-10 can)',
    damagedBy: 'Sənə vurdu! (-10 can)',
    diedLobby: 'Öldün! Lobiyə qayıtdın. Yatağa və ya 150 m uzağa doğulacaqsan.',
    inventory: 'Anbar',
  },
  tr: {
    joinWorld: 'Dünyaya Katıl',
    playSubtitle: 'Açık 3D dünya • İnşaat, klanlar ve sesli sohbet',
    blocks: 'Bloklar',
    all: 'Tümü',
    houseBlocks: 'Ev Blokları',
    lights: 'Işıklar',
    clans: 'Klanlar',
    chat: 'Sohbet',
    outfit: 'Kıyafet',
    settings: 'Ayarlar',
    language: 'Dil',
    playerName: 'Oyuncu Adı',
    save: 'Kaydet',
    controlMode: 'Hareket Modu',
    joystick: 'Joystick',
    buttons: 'Ok Tuşları',
    sensitivity: 'Bakış Hassasiyeti',
    buttonSize: 'Tuş Boyutu',
    joystickSize: 'Joystick Boyutu',
    opacity: 'Saydamlık',
    renderDistance: 'Görüş Mesafesi (FPS)',
    editHud: 'Tuşların Yerini Değiştir',
    done: 'Bitti',
    reset: 'Sıfırla',
    dragHint: 'Tuşları sürükleyerek yerini değiştir',
    returnHome: 'Başlangıca Dön',
    returnBed: 'Yatağıma Dön',
    returningBed: 'Yatağıma dönülüyor...',
    returnBedHint: 'Hasar alırsan iptal olur',
    returnBedCancelled: 'Hasar aldın! Yatağa dönüş iptal oldu.',
    saveBed: 'Yatakta Kaydet (3 sn)',
    savingBed: 'Yatak kaydediliyor...',
    bedSaved: 'Yatak kaydedildi!',
    hitHint: 'Balta saldırısı',
    breakLabel: 'KIR',
    placeLabel: 'KOY',
    jumpLabel: 'ZIPLA',
    killedMsg: 'öldürüldü!',
    fruitHealed: '+20 Can (Meyve)',
    hpFull: 'Canın dolu (100)',
    respawned: 'Yeniden doğdun!',
    micOn: 'Mikrofon: Açık',
    micOff: 'Mikrofon: Kapalı',
    raidTitle: 'EV / YATAK SALDIRISI!',
    raidBed: 'yatağını kırdı!',
    raidHouse: 'evinin bloklarına zarar verdi',
    understood: 'Anladım',
    rotateHint: 'Daha rahat oynamak için telefonu yan çevirin',
    fullscreenLandscape: 'Tam ekran / Yatay ekran',
    freeInfinite: 'Tümü ücretsiz ve sınırsız',
    activeSlot: 'aktif slot',
    thirdPersonOn: '3. Şahıs',
    firstPersonOn: '1. Şahıs',
    sendPlaceholder: 'Mesaj yaz...',
    noMessages: 'Henüz mesaj yok.',
    globalChat: 'Genel Sohbet',
    createClan: 'Yeni Klan Oluştur',
    create: 'Oluştur',
    join: 'Katıl',
    leave: 'Ayrıl',
    yourClan: 'Klanın',
    noClans: 'Henüz klan yok.',
    owner: 'Kurucu',
    members: 'üye',
    shirt: 'Gömlek',
    pants: 'Pantolon',
    shoes: 'Ayakkabı',
    hair: 'Saç',
    skin: 'Ten',
    saveClose: 'Kaydet ve Kapat',
    outfitSaved: 'Kıyafet rengi kaydedildi',
    hitPlayer: 'Vurdun! (-10 can)',
    damagedBy: 'Sana vurdu! (-10 can)',
    diedLobby: 'Öldün! Lobiye döndün. Yatağına veya 150 m uzağa doğacaksın.',
    inventory: 'Envanter',
  },
  ru: {
    joinWorld: 'Войти в мир',
    playSubtitle: 'Открытый 3D мир • Строительство, кланы и голосовой чат',
    blocks: 'Блоки',
    all: 'Все',
    houseBlocks: 'Блоки дома',
    lights: 'Свет',
    clans: 'Кланы',
    chat: 'Чат',
    outfit: 'Одежда',
    settings: 'Настройки',
    language: 'Язык',
    playerName: 'Имя игрока',
    save: 'Сохранить',
    controlMode: 'Управление',
    joystick: 'Джойстик',
    buttons: 'Кнопки',
    sensitivity: 'Чувствительность',
    buttonSize: 'Размер кнопок',
    joystickSize: 'Размер джойстика',
    opacity: 'Прозрачность',
    renderDistance: 'Дальность (FPS)',
    editHud: 'Настроить кнопки',
    done: 'Готово',
    reset: 'Сброс',
    dragHint: 'Перетаскивайте кнопки по экрану',
    returnHome: 'К началу',
    returnBed: 'К кровати',
    returningBed: 'Возврат к кровати...',
    returnBedHint: 'При уроне отменится',
    returnBedCancelled: 'Вы получили урон! Возврат отменён.',
    saveBed: 'Сохранить кровать (3с)',
    savingBed: 'Сохранение кровати...',
    bedSaved: 'Кровать сохранена!',
    hitHint: 'Удар топором',
    breakLabel: 'ЛОМАТЬ',
    placeLabel: 'СТАВИТЬ',
    jumpLabel: 'ПРЫЖОК',
    killedMsg: 'убит!',
    fruitHealed: '+20 ХП (Фрукт)',
    hpFull: 'Здоровье полное (100)',
    respawned: 'Вы возродились!',
    micOn: 'Микрофон: Вкл',
    micOff: 'Микрофон: Выкл',
    raidTitle: 'НАПАДЕНИЕ НА ДОМ!',
    raidBed: 'сломал вашу кровать!',
    raidHouse: 'повредил ваш дом',
    understood: 'Понятно',
    rotateHint: 'Поверните телефон горизонтально для удобства',
    fullscreenLandscape: 'Полный экран / Альбомный режим',
    freeInfinite: 'Всё бесплатно и бесконечно',
    activeSlot: 'слот',
    thirdPersonOn: 'От 3-го лица',
    firstPersonOn: 'От 1-го лица',
    sendPlaceholder: 'Написать сообщение...',
    noMessages: 'Сообщений пока нет.',
    globalChat: 'Общий чат',
    createClan: 'Создать клан',
    create: 'Создать',
    join: 'Вступить',
    leave: 'Выйти',
    yourClan: 'Ваш клан',
    noClans: 'Кланов пока нет.',
    owner: 'Лидер',
    members: 'уч.',
    shirt: 'Рубашка',
    pants: 'Брюки',
    shoes: 'Обувь',
    hair: 'Волосы',
    skin: 'Кожа',
    saveClose: 'Сохранить и закрыть',
    outfitSaved: 'Цвет одежды сохранён',
    hitPlayer: 'Удар! (-10 ХП)',
    damagedBy: 'Вас ударили! (-10 ХП)',
    diedLobby: 'Вы погибли! Возврат в лобби. Возрождение у кровати или в 150 м.',
    inventory: 'Инвентарь',
  },
  en: {
    joinWorld: 'Join World',
    playSubtitle: 'Open 3D world • Building, clans & proximity voice',
    blocks: 'Blocks',
    all: 'All',
    houseBlocks: 'House Blocks',
    lights: 'Lights',
    clans: 'Clans',
    chat: 'Chat',
    outfit: 'Outfit',
    settings: 'Settings',
    language: 'Language',
    playerName: 'Player Name',
    save: 'Save',
    controlMode: 'Control Mode',
    joystick: 'Joystick',
    buttons: 'Arrow Buttons',
    sensitivity: 'Look Sensitivity',
    buttonSize: 'Button Size',
    joystickSize: 'Joystick Size',
    opacity: 'Opacity',
    renderDistance: 'View Distance (FPS)',
    editHud: 'Customize Buttons',
    done: 'Done',
    reset: 'Reset',
    dragHint: 'Drag buttons anywhere on screen',
    returnHome: 'Return to Spawn',
    returnBed: 'Return to Bed',
    returningBed: 'Returning to bed...',
    returnBedHint: 'Cancels if you take damage',
    returnBedCancelled: 'You took damage! Return cancelled.',
    saveBed: 'Save Bed (3s)',
    savingBed: 'Saving bed...',
    bedSaved: 'Bed saved!',
    hitHint: 'Axe attack',
    breakLabel: 'HIT',
    placeLabel: 'PLACE',
    jumpLabel: 'JUMP',
    killedMsg: 'was defeated!',
    fruitHealed: '+20 HP (Fruit)',
    hpFull: 'Health is full (100)',
    respawned: 'Respawned!',
    micOn: 'Mic: On',
    micOff: 'Mic: Off',
    raidTitle: 'HOUSE / BED RAID!',
    raidBed: 'destroyed your bed!',
    raidHouse: 'damaged your house blocks',
    understood: 'Got it',
    rotateHint: 'Rotate your phone sideways for landscape play',
    fullscreenLandscape: 'Fullscreen / Landscape',
    freeInfinite: 'Everything is free & infinite',
    activeSlot: 'slot',
    thirdPersonOn: '3rd Person',
    firstPersonOn: '1st Person',
    sendPlaceholder: 'Type a message...',
    noMessages: 'No messages yet.',
    globalChat: 'Global Chat',
    createClan: 'Create New Clan',
    create: 'Create',
    join: 'Join',
    leave: 'Leave',
    yourClan: 'Your Clan',
    noClans: 'No clans yet.',
    owner: 'Owner',
    members: 'members',
    shirt: 'Shirt',
    pants: 'Pants',
    shoes: 'Shoes',
    hair: 'Hair',
    skin: 'Skin',
    saveClose: 'Save & Close',
    outfitSaved: 'Outfit color saved',
    hitPlayer: 'Hit! (-10 HP)',
    damagedBy: 'Hit you! (-10 HP)',
    diedLobby: 'You died! Back to lobby. You will respawn at your bed or 150 m away.',
    inventory: 'Inventory',
  },
};

export const LANG_LABELS: Record<LangCode, string> = {
  az: 'AZ',
  tr: 'TR',
  ru: 'RU',
  en: 'EN',
};

const LANG_KEY = 'craftworld_lang_v1';

export function detectInitialLang(): LangCode {
  try {
    const saved = window.localStorage.getItem(LANG_KEY);
    if (saved === 'az' || saved === 'tr' || saved === 'ru' || saved === 'en') return saved;
  } catch {
    // Ignore storage errors
  }
  const tgLang = window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code?.toLowerCase() || '';
  const navLang = (navigator.language || '').toLowerCase();
  const code = (tgLang || navLang).slice(0, 2);
  if (code === 'tr') return 'tr';
  if (code === 'az') return 'az';
  if (code === 'ru') return 'ru';
  if (code === 'en') return 'en';
  return 'en';
}

export function saveLang(lang: LangCode): void {
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    // Ignore
  }
}

export function getT(lang: LangCode): Translations {
  return DICTS[lang] || DICTS.en;
}
