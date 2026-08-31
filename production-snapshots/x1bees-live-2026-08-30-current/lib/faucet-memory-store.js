'use strict';

class MemoryFaucetStore {
  constructor() { this.challenges = new Map(); this.attempts = []; this._tail = Promise.resolve(); }

  async _exclusive(fn) {
    const prior = this._tail;
    let release;
    this._tail = new Promise(resolve => { release = resolve; });
    await prior;
    try { return await fn(); } finally { release(); }
  }

  async createChallenge(challenge) {
    return this._exclusive(async () => {
      const existing = this.challenges.get(challenge.nonce);
      if (existing) {
        if (JSON.stringify(existing) !== JSON.stringify(challenge)) throw new Error('Challenge collision');
        return { ...existing };
      }
      this.challenges.set(challenge.nonce, { ...challenge });
      return { ...challenge };
    });
  }

  async withClaimLock(_identity, fn) {
    return this._exclusive(() => fn({
      getChallenge: async nonce => { const v = this.challenges.get(nonce); return v && { ...v }; },
      findAttemptByNonce: async nonce => { const v = this.attempts.find(x => x.nonce === nonce); return v && structuredClone(v); },
      listAttempts: async () => structuredClone(this.attempts),
      insertAttempt: async attempt => { this.attempts.push(structuredClone(attempt)); return structuredClone(attempt); },
      updateAttempt: async attempt => {
        const index = this.attempts.findIndex(x => x.id === attempt.id);
        if (index < 0) throw new Error('Attempt missing');
        this.attempts[index] = structuredClone(attempt);
        return structuredClone(attempt);
      },
      consumeChallenge: async (nonce, consumedAt) => { const value = this.challenges.get(nonce); if (!value) throw new Error('Challenge missing'); value.consumedAt ||= consumedAt; },
    }));
  }
}

module.exports = { MemoryFaucetStore };
