import {
  AudioLines, Bluetooth, Briefcase, Cable, Film, Gamepad2, Headphones, Headset, Laptop, Mic, MicVocal, Monitor,
  Moon, Music, Radio, Speaker, Tv, Usb, Volume2, Zap, Globe, Play, Pause, SkipForward, SkipBack, Camera, Video,
  MessageSquare, Rocket, Folder, Calendar, Keyboard, Sun, Star, Home, Code, Clapperboard,
  Power, RotateCcw, Lock,
  type LucideIcon,
} from "lucide-react";

/** ユーザーが選べるアイコン（設定には名前で保存） */
export const ICONS: Record<string, LucideIcon> = {
  speaker: Speaker,
  headphones: Headphones,
  headset: Headset,
  mic: Mic,
  micVocal: MicVocal,
  monitor: Monitor,
  tv: Tv,
  bluetooth: Bluetooth,
  usb: Usb,
  cable: Cable,
  audioLines: AudioLines,
  radio: Radio,
  laptop: Laptop,
  gamepad: Gamepad2,
  music: Music,
  film: Film,
  briefcase: Briefcase,
  moon: Moon,
  power: Power,
  restart: RotateCcw,
  lock: Lock,
  zap: Zap,
  volume: Volume2,
  globe: Globe,
  play: Play,
  pause: Pause,
  next: SkipForward,
  prev: SkipBack,
  camera: Camera,
  video: Video,
  message: MessageSquare,
  rocket: Rocket,
  folder: Folder,
  calendar: Calendar,
  keyboard: Keyboard,
  sun: Sun,
  star: Star,
  home: Home,
  code: Code,
  clapperboard: Clapperboard,
};

export function iconByName(name: string | undefined, fallback: LucideIcon): LucideIcon {
  return (name && ICONS[name]) || fallback;
}

/** デバイス名からアイコンを推測（ユーザーが未設定の場合のみ） */
export function guessDeviceIcon(name: string, capture: boolean): LucideIcon {
  const n = name.toLowerCase();
  if (/bluetooth|airpods|buds|wh-|wf-/.test(n)) return Bluetooth;
  if (/headset|ヘッドセット/.test(n)) return Headset;
  if (/headphone|ヘッドホン|ヘッドフォン/.test(n)) return Headphones;
  if (/hdmi|displayport|nvidia|amd high definition|monitor|モニター|lg |dell|tv/.test(n)) return Monitor;
  if (/virtual|vb-audio|voicemeeter|cable/.test(n)) return Cable;
  if (capture) return Mic;
  return Speaker;
}
