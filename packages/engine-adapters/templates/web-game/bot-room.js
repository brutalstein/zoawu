/*
 * Where the player of a light game is asked: this side of the worker (bot.js) is trusted, what comes out of it is not.
 * Only an answer to what was asked last is one. Who thinks too long or talks unasked is ended, and stays so.
 */
const MOST_ANSWER = 2_000, MOST_UNASKED = 20;
const openBot = (code) => {
  const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" })), worker = new Worker(url);
  let id = 0, unasked = 0, broken, wait;
  const close = () => { worker.terminate(); URL.revokeObjectURL(url); };
  const breaks = (fault) => { broken ??= fault; close(); wait?.({ fault: broken }); };
  worker.onerror = (e) => { e.preventDefault(); breaks(`The script cannot run without the game, so its bot cannot be asked: ${e.message}. At the top of the script may stand only plain values and functions.`); };
  worker.onmessage = ({ data }) => {
    if (!wait || data?.id !== id) return void (++unasked > MOST_UNASKED && breaks("The bot talks without being asked."));
    if (typeof data.fault === "string") return wait({ fault: data.fault.slice(0, 1200) });
    if (typeof data.act !== "string" || data.act.length > MOST_ANSWER) return wait({ fault: "The bot answered with more than a hand can do." });
    wait({ act: data.act });
  };
  return {
    ask: (text, most) => new Promise((done) => {
      if (broken) return done({ fault: broken });
      const late = setTimeout(() => breaks(`The bot thought for more than ${most / 1000} seconds.`), most);
      wait = (answer) => { clearTimeout(late); wait = undefined; done(answer); };
      worker.postMessage({ id: ++id, text });
    }),
    close,
  };
};
