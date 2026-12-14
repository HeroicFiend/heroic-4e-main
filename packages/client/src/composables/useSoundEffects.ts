/**
 * useSoundEffects — Optional VTT sound effects via Web Audio API.
 *
 * Toggleable per-sound and master mute. Respects device silent mode.
 * Sounds are lightweight oscillator-based (no audio file downloads).
 */

import { ref, reactive } from 'vue';

export type SoundEffect =
  | 'diceRoll' | 'criticalHit' | 'criticalMiss'
  | 'turnChange' | 'damageTaken' | 'healing'
  | 'sessionStart' | 'sessionEnd' | 'timerWarning';

const SOUND_LABELS: Record<SoundEffect, string> = {
  diceRoll: 'Dice Roll',
  criticalHit: 'Critical Hit',
  criticalMiss: 'Critical Miss',
  turnChange: 'Turn Change',
  damageTaken: 'Damage Taken',
  healing: 'Healing',
  sessionStart: 'Session Start',
  sessionEnd: 'Session End',
  timerWarning: 'Timer Warning',
};

export function useSoundEffects() {
  const masterEnabled = ref(true);
  const volume = ref(0.3); // 0-1
  const enabledSounds = reactive<Record<SoundEffect, boolean>>({
    diceRoll: true,
    criticalHit: true,
    criticalMiss: true,
    turnChange: true,
    damageTaken: true,
    healing: true,
    sessionStart: true,
    sessionEnd: true,
    timerWarning: true,
  });

  let audioCtx: AudioContext | null = null;

  function getAudioContext(): AudioContext | null {
    if (!masterEnabled.value) return null;
    if (!audioCtx) {
      try {
        audioCtx = new AudioContext();
      } catch {
        return null; // Audio not available
      }
    }
    return audioCtx;
  }

  /** Play a short tone using oscillator (no audio files needed). */
  function playTone(frequency: number, durationMs: number, type: OscillatorType = 'sine', vol?: number): void {
    const ctx = getAudioContext();
    if (!ctx) return;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = frequency;
    gain.gain.value = vol ?? volume.value;

    // Fade out
    gain.gain.setValueAtTime(vol ?? volume.value, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationMs / 1000);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + durationMs / 1000);
  }

  /** Play a sequence of tones. */
  function playSequence(tones: Array<{ freq: number; dur: number; delay: number; type?: OscillatorType }>): void {
    const ctx = getAudioContext();
    if (!ctx) return;

    for (const tone of tones) {
      setTimeout(() => playTone(tone.freq, tone.dur, tone.type ?? 'sine'), tone.delay);
    }
  }

  // ── Sound definitions ──────────────────────────────────────

  function play(sound: SoundEffect): void {
    if (!masterEnabled.value || !enabledSounds[sound]) return;

    switch (sound) {
      case 'diceRoll':
        // Quick rattling sound
        playSequence([
          { freq: 800, dur: 40, delay: 0, type: 'square' },
          { freq: 600, dur: 40, delay: 50, type: 'square' },
          { freq: 900, dur: 40, delay: 100, type: 'square' },
          { freq: 500, dur: 60, delay: 150, type: 'square' },
        ]);
        break;

      case 'criticalHit':
        // Rising triumphant tone
        playSequence([
          { freq: 440, dur: 100, delay: 0 },
          { freq: 660, dur: 100, delay: 80 },
          { freq: 880, dur: 200, delay: 160 },
        ]);
        break;

      case 'criticalMiss':
        // Descending sad tone
        playSequence([
          { freq: 400, dur: 150, delay: 0, type: 'sawtooth' },
          { freq: 250, dur: 200, delay: 120, type: 'sawtooth' },
        ]);
        break;

      case 'turnChange':
        // Subtle chime
        playTone(660, 150);
        break;

      case 'damageTaken':
        // Low thud
        playTone(120, 150, 'sine', volume.value * 0.6);
        break;

      case 'healing':
        // Gentle ascending shimmer
        playSequence([
          { freq: 523, dur: 100, delay: 0 },
          { freq: 659, dur: 100, delay: 80 },
          { freq: 784, dur: 150, delay: 160 },
        ]);
        break;

      case 'sessionStart':
        // Horn-like fanfare
        playSequence([
          { freq: 262, dur: 200, delay: 0, type: 'sawtooth' },
          { freq: 330, dur: 200, delay: 200, type: 'sawtooth' },
          { freq: 392, dur: 300, delay: 400, type: 'sawtooth' },
        ]);
        break;

      case 'sessionEnd':
        // Descending horn
        playSequence([
          { freq: 392, dur: 200, delay: 0, type: 'sawtooth' },
          { freq: 262, dur: 300, delay: 200, type: 'sawtooth' },
        ]);
        break;

      case 'timerWarning':
        // Urgent beeps
        playSequence([
          { freq: 880, dur: 80, delay: 0, type: 'square' },
          { freq: 880, dur: 80, delay: 200, type: 'square' },
          { freq: 880, dur: 80, delay: 400, type: 'square' },
        ]);
        break;
    }
  }

  function toggleMaster(): void {
    masterEnabled.value = !masterEnabled.value;
  }

  function toggleSound(sound: SoundEffect): void {
    enabledSounds[sound] = !enabledSounds[sound];
  }

  return {
    masterEnabled,
    volume,
    enabledSounds,
    soundLabels: SOUND_LABELS,
    play,
    toggleMaster,
    toggleSound,
  };
}
