// Fixed-window ceilings. Tests replace this module, never production environment values.
export const quotas = {
  // per session, trusted address, global
  chat: [12, 40, 100], history: [90, 240, 1200], ratings: [30, 80, 600],
  movies: [20, 60, 150], tools: [30, 100, 300],
} as const;

export const generation = { steps: 3, tokensPerStep: 2048, hourlyTokens: 614400 } as const;
