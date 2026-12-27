/*
 * The player of a light game, alone in a worker of an empty page: no game, no page, no disk, no network. The script of the
 * game runs here once more, only to hand over its bot(look, memory). It is asked with plain text and answers with plain text.
 */
(() => {
  "use strict";
  const post = self.postMessage.bind(self), read = JSON.parse, write = JSON.stringify;
  // At the top of a script may stand a vector or a color. Here it is nothing, and nothing goes on from it.
  const nothing = new Proxy(function () {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => 0 : nothing), set: () => true, apply: () => nothing, construct: () => nothing });
  for (const engine of ["Phaser", "THREE", "CANNON"]) self[engine] = nothing;
  self.window = self;
  let def, memory = {}, round;
  self.Zoawu = { game: (what) => void (def = what) };
  const frozen = (value) => { if (value && typeof value === "object") { Object.values(value).forEach(frozen); Object.freeze(value); } return value; };
  self.addEventListener("message", ({ data: { id, text } }) => {
    try {
      const look = frozen(read(text));
      if (typeof def?.bot !== "function") throw new Error("The game has no bot(look, memory).");
      if (look.round !== round) { round = look.round; memory = {}; }
      post({ id, act: write(def.bot(look, memory) ?? {}) });
    } catch (error) { post({ id, fault: String(error?.stack || error).slice(0, 1200) }); }
  });
})();
