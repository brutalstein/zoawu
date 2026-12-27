const FULL = /out of (?:(?:gpu|video|device|host|system) )?memory|out_?of_?(?:device_?|host_?|video_?)?memory|(?:failed|unable) to allocate|requires more system memory|not enough (?:(?:gpu|video|system) )?memory|bad_alloc/i;

/** Programs say a full memory in many ways. This says it in one, with what a person can do about it. */
export const memoryFull = (said: string): string | undefined =>
  FULL.test(said) ? "The memory of the graphics card or the computer is full. Close other programs that use it, then go on from here." : undefined;
