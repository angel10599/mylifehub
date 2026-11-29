import type { AlarmTone } from "../data/types";

export const ALARM_TONES: { id: AlarmTone; label: string; hint: string }[] = [
  { id: "chime", label: "Pastel chime", hint: "Gentle wind-chime fifths" },
  { id: "musicbox", label: "Kawaii music box", hint: "Warm plucked celesta notes" },
  { id: "bells", label: "Cloud bells", hint: "Soft glassy bell triad" },
  { id: "droplet", label: "Dewdrop", hint: "Light ascending water drops" },
  { id: "sunbeam", label: "Sunbeam", hint: "Calm warm chord swell" },
];

let ctx: AudioContext | null = null;
let loopTimer: number | undefined;
let unlocked = false;

function getContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  return ctx;
}

/** Call on user interaction to unlock Web Audio in browsers with strict autoplay rules. */
export function unlockAlarmAudio(): boolean {
  const ac = getContext();
  if (!ac) return false;
  if (ac.state === "suspended") {
    void ac.resume().then(() => {
      unlocked = ac.state === "running";
    });
  } else {
    unlocked = ac.state === "running";
  }
  return unlocked;
}

export function isAudioUnlocked(): boolean {
  const ac = getContext();
  return !!ac && ac.state === "running";
}

function playNote(
  ac: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  gainPeak: number,
  type: OscillatorType = "sine",
) {
  const t0 = ac.currentTime + startOffset;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t0);

  // Smooth fade-in and exponential decay so tones are never harsh or startling
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.linearRampToValueAtTime(Math.max(0.001, gainPeak), t0 + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start(t0);
  osc.stop(t0 + duration + 0.03);
}

/** Plays one soft motif of the selected tone. Returns false if browser blocked autoplay. */
export async function playToneOnce(tone: AlarmTone, volume = 0.45): Promise<boolean> {
  const ac = getContext();
  if (!ac) return false;
  if (ac.state === "suspended") {
    try {
      await ac.resume();
    } catch {
      return false;
    }
  }
  if (ac.state !== "running") return false;

  // Cap peak gain conservatively so alerts stay pleasant and non-jarring
  const v = Math.min(1, Math.max(0.05, volume)) * 0.24;

  switch (tone) {
    case "chime":
      playNote(ac, 523.25, 0, 0.55, v * 0.85, "sine"); // C5
      playNote(ac, 783.99, 0.14, 0.65, v * 0.7, "triangle"); // G5
      playNote(ac, 1046.5, 0.28, 0.85, v * 0.55, "sine"); // C6
      break;
    case "musicbox":
      [523.25, 659.25, 783.99, 987.77, 1046.5].forEach((f, i) => {
        playNote(ac, f, i * 0.12, 0.55, v * 0.8, "triangle");
      });
      break;
    case "bells":
      playNote(ac, 587.33, 0, 0.9, v * 0.75, "sine"); // D5
      playNote(ac, 880, 0.04, 0.95, v * 0.55, "sine"); // A5
      playNote(ac, 1174.66, 0.22, 1.0, v * 0.5, "sine"); // D6
      break;
    case "droplet":
      [440, 554.37, 659.25, 880].forEach((f, i) => {
        playNote(ac, f, i * 0.11, 0.36, v * 0.85, "sine");
      });
      break;
    case "sunbeam":
      playNote(ac, 440, 0, 0.8, v * 0.65, "sine");
      playNote(ac, 554.37, 0.15, 0.85, v * 0.6, "sine");
      playNote(ac, 659.25, 0.3, 0.95, v * 0.55, "triangle");
      playNote(ac, 830.61, 0.45, 1.05, v * 0.45, "sine");
      break;
  }
  return true;
}

export function stopAlarmSound() {
  if (loopTimer !== undefined) {
    window.clearInterval(loopTimer);
    loopTimer = undefined;
  }
}

export async function startAlarmSound(
  tone: AlarmTone,
  volume: number,
  repeat: boolean,
): Promise<{ playing: boolean; blocked: boolean }> {
  stopAlarmSound();
  const ok = await playToneOnce(tone, volume);
  if (!ok) return { playing: false, blocked: true };
  if (repeat) {
    loopTimer = window.setInterval(() => {
      void playToneOnce(tone, volume);
    }, 3400);
  }
  return { playing: true, blocked: false };
}
