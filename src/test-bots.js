export const TEST_BOTS = [
  { id: 'galatic', name: 'galatic' },
  { id: 'vortex', name: 'vortex' },
  { id: 'neptune', name: 'neptune' },
  { id: 'star', name: 'star' },
  { id: 'white-hole', name: 'white hole' },
];

// These lightweight local participants exercise the call interface without creating accounts or
// consuming real room slots. VoiceRoom's microphone meter tells them when the user is speaking.
export class TestBotVoiceManager {
  constructor(onChange) {
    this.onChange = onChange;
    this.sessions = new Map();
    this.userIsSpeaking = false;
    this.unmuteTimers = new Map();
  }

  get participants() {
    return [...this.sessions.values()];
  }

  add(bot) {
    if (this.sessions.has(bot.id)) return;
    this.sessions.set(bot.id, {
      id: `test-bot:${bot.id}`,
      botId: bot.id,
      name: bot.name,
      muted: this.userIsSpeaking,
      speaking: false,
      isTestBot: true,
    });
    this.onChange?.();
  }

  hearUser(speaking) {
    this.userIsSpeaking = Boolean(speaking);
    let changed = false;
    for (const bot of this.sessions.values()) {
      window.clearTimeout(this.unmuteTimers.get(bot.id));
      this.unmuteTimers.delete(bot.id);
      if (this.userIsSpeaking) {
        if (bot.muted) continue;
        bot.muted = true;
        changed = true;
      } else if (bot.muted) {
        const timer = window.setTimeout(() => {
          this.unmuteTimers.delete(bot.id);
          if (this.userIsSpeaking || this.sessions.get(bot.botId) !== bot) return;
          bot.muted = false;
          this.onChange?.();
        }, 1000);
        this.unmuteTimers.set(bot.id, timer);
      }
    }
    if (changed) this.onChange?.();
  }

  leaveAll() {
    for (const timer of this.unmuteTimers.values()) window.clearTimeout(timer);
    this.unmuteTimers.clear();
    this.sessions.clear();
    this.userIsSpeaking = false;
    this.onChange?.();
  }
}
