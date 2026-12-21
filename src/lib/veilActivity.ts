/**
 * A tiny shared signal so the chat panel can stir the hero's tissue veil.
 * The veil reads it every frame; nothing here causes a React render.
 *
 * setVeilThinking(true/false): while true, waves sweep back to back
 * instead of every few seconds.
 */
const state = { thinking: false };

export function setVeilThinking(on: boolean) {
  state.thinking = on;
}

export function getVeilActivity(): Readonly<typeof state> {
  return state;
}
