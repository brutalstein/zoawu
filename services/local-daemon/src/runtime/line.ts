/** The computer does one heavy thing at a time: a mission in Unreal, a picture or a model on the graphics card. */
export class Line {
  private last: Promise<void> = Promise.resolve();
  private length = 0;

  async take<T>(signal: AbortSignal, waits: () => void, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    let done!: () => void, stop: (() => void) | undefined;
    const before = this.last, mine = new Promise<void>((resolve) => (done = resolve));
    this.last = before.then(() => mine);
    if (this.length++) waits();
    try {
      await Promise.race([before, new Promise<void>((resolve) => {
        stop = () => resolve();
        signal.addEventListener("abort", stop, { once: true });
      })]);
      signal.throwIfAborted();
      return await work();
    } finally {
      if (stop) signal.removeEventListener("abort", stop);
      this.length--;
      done();
    }
  }
}
