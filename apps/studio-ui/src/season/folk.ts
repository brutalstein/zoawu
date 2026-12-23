/** Who comes by at New Year. Everybody is drawn once for each pose, and then only copied. */

export type Paper = OffscreenCanvasRenderingContext2D;

type Paint = string | ((to: Paper) => CanvasGradient);
interface Shape {
  d: string;
  fill?: Paint;
  stroke?: string;
  wide?: number;
  faint?: number;
}
const down = (top: number, low: number, ...stops: ReadonlyArray<readonly [number, string]>): Paint => (to) => {
  const light = to.createLinearGradient(0, top, 0, low);
  for (const [at, colour] of stops) light.addColorStop(at, colour);
  return light;
};
const around = (x: number, y: number, r: number, ...stops: ReadonlyArray<readonly [number, string]>): Paint => (to) => {
  const light = to.createRadialGradient(x, y, 0, x, y, r);
  for (const [at, colour] of stops) light.addColorStop(at, colour);
  return light;
};
const oval = (x: number, y: number, a: number, b = a) => `M${x - a} ${y}a${a} ${b} 0 1 0 ${2 * a} 0a${a} ${b} 0 1 0 ${-2 * a} 0z`;

const paths = new WeakMap<Shape, Path2D>();
function paint(to: Paper, shapes: readonly Shape[]) {
  to.lineCap = to.lineJoin = "round";
  for (const shape of shapes) {
    let path = paths.get(shape);
    if (!path) paths.set(shape, (path = new Path2D(shape.d)));
    to.globalAlpha = shape.faint ?? 1;
    if (shape.fill) {
      to.fillStyle = typeof shape.fill === "string" ? shape.fill : shape.fill(to);
      to.fill(path);
    }
    if (shape.stroke) {
      to.strokeStyle = shape.stroke;
      to.lineWidth = shape.wide ?? 1;
      to.stroke(path);
    }
  }
  to.globalAlpha = 1;
}

/** Part of somebody that moves on its own, round a point. */
function part(to: Paper, x: number, y: number, turn: number, work: () => void) {
  to.save();
  to.translate(x, y);
  to.rotate((turn * Math.PI) / 180);
  to.translate(-x, -y);
  work();
  to.restore();
}

const swing = (share: number) => 0.5 - 0.5 * Math.cos(2 * Math.PI * share);

// ---------------------------------------------------------------- the reindeer

const HIDE = down(6, 37, [0, "#c48f60"], [0.55, "#a87148"], [1, "#7f5132"]);
const leg = (colour: string): Shape[] => [
  { d: "M-2.200-1.500C-1.800 4-1 6-1.300 9.500L-1.600 17.500H1.100L1.500 9.500C2.200 6 2.800 3 2.600-1.500Z", fill: colour },
  { d: "M-1.700 17h3l.5 2.600h-3.800z", fill: "#2c1b10" },
];
const [FAR, NEAR] = [leg("#6f472c"), leg("#94633e")];
const BODY: Shape[] = [
  { d: "M10 27C6 26.500 4.500 23.500 5.500 21c3 0 5.500 2 6 4.500z", fill: "#f4e9da" },
  { d: "M9 30C9 23.500 15 21.500 22 22 29 22.500 34 21.500 38.500 20.500 43 21 44.500 25 43 28.500 41.500 32.500 38.500 33.600 35 33.200 29 32.700 25 33 21 34.500 17 37.500 9.500 37 9 30Z", fill: HIDE },
  { d: "M19 35C24 32.400 30 32.400 35 33.200 30 34.900 24 35.600 19 35Z", fill: "#e4cdb0" },
];
const SADDLE: Shape[] = [
  { d: "M20.500 21.900C25 22.500 29 22.400 33.500 21.600L35 30.400C30 32 24.500 32.200 19.800 31.300Z", fill: "#c62f3a" },
  { d: "M19.800 31.300C24.500 32.200 30 32 35 30.400", stroke: "#f5cb7a", wide: 1.5 },
];
const HEAD: Shape[] = [
  { d: "M48 8.500C50 4.500 49.300 1 47.500-3M49.400 3.500C51.500 2.300 52.600.6 52.900-1.500", stroke: "#e8d3ab", wide: 1.5, faint: 0.7 },
  { d: "M46 8.500C45 3.500 42 1.500 38.500-1.500M44 3.700C41.500 2.800 39.500 3 37.300 4.200M41.800.8C41.600-1 42-2.500 43-4", stroke: "#e8d3ab", wide: 1.5 },
  { d: "M35.500 22C39 18 40.500 11 44.500 8.500 47.500 7 50 8.500 52 10.500L56 13.300C57.300 14.500 56.500 16.500 54.800 16.600L49.500 17C47.500 19.500 46.500 24 44 28 41 31 35 28 35.500 22Z", fill: HIDE },
  { d: "M48.500 18C46.800 21 46 25 43.500 28.300 42 30.200 39.500 30 38 28.500 42 26.500 44.500 22 46 17.300Z", fill: "#ecdcc5" },
  { d: "M45 10.500C41 10 38.500 8 38 5.800 41.300 5.400 44.300 7 46 9.300Z", fill: "#8a5a38" },
  { d: oval(49.3, 11.6, 1.05), fill: "#1c110a" },
  { d: oval(49.7, 11.2, 0.35), fill: "#fff" },
];
const NOSE: Shape[] = [{ d: oval(56, 14.3, 1.5), fill: "#2c1b10" }];
const RED_NOSE: Shape[] = [
  { d: oval(56, 14.3, 6.5), fill: around(56, 14.3, 6.5, [0, "rgb(255 106 85 / 0.75)"], [1, "rgb(255 106 85 / 0)"]) },
  { d: oval(56, 14.3, 2.3), fill: "#ff4b3e" },
];
const COLLAR: Shape[] = [
  { d: "M37.300 19.800C40 23 43 25 46.300 25.300", stroke: "#c62f3a", wide: 2.6 },
  { d: oval(44.5, 26.6, 1.7), fill: "#f5cb7a" },
];

export interface Pose {
  who: "lead" | "team" | "wild";
  /** How far in the stride, 0 to 1. Nothing: it stands. */
  stride?: number | undefined;
  /** 0 looks up, 1 eats from the ground. */
  bow: number;
}

/** From the side, looking to the right, 64 x 60 with the antlers 6 over zero. */
function deer(to: Paper, { who, stride, bow }: Pose) {
  const dressed = who !== "wild";
  const [back, front] = dressed ? [-38, 34] : [-17, 17];
  const one = (x: number, y: number, late: number, shapes: Shape[]) => {
    to.save();
    to.translate(x, y);
    if (stride !== undefined) to.rotate(((back + (front - back) * swing(stride + late)) * Math.PI) / 180);
    paint(to, shapes);
    to.restore();
  };
  const leap = dressed && stride !== undefined ? swing(stride) : undefined;
  part(to, 28, 28, leap === undefined ? 0 : -3 + 6 * leap, () => {
    to.translate(0, -1.5 * (leap ?? 0));
    one(18, 33, 0.5, FAR);
    one(40, 31, 0.2, FAR);
    paint(to, BODY);
    one(14, 33, 0, NEAR);
    one(37, 31, 0.7, NEAR);
    if (dressed) paint(to, SADDLE);
    to.save();
    to.translate(bow, 5 * bow);
    part(to, 39, 25, 88 * bow, () => {
      paint(to, HEAD);
      paint(to, who === "lead" ? RED_NOSE : NOSE);
      if (dressed) paint(to, COLLAR);
    });
    to.restore();
  });
}

// ---------------------------------------------------------------- Santa, and the snowman

const SANTA: Shape[] = [
  { d: "M8 58H60C70 58 74 52 72 45 71 42 67 42 67 45", stroke: "#f0c36c", wide: 2.2 },
  { d: "M22 50V58M50 50V58", stroke: "#d9a550", wide: 2 },
  { d: "M6 30C2 17 10 8 19 11 27 12 29 20 26 32Z", fill: "#6d8a55" },
  { d: "M14 12C13 8 15 6 18 6 20 7 20 9 18.500 11.500Z", fill: "#6d8a55" },
  { d: "M13.500 12.300L19.500 11.400", stroke: "#f0c36c", wide: 2 },
  { d: "M23 13l7-1 1.500 9-7 1.500z", fill: "#e8b34b" },
  { d: "M26.500 12.500l1.600 9.300", stroke: "#c62f3a", wide: 1.5 },
  { d: "M30 42C28 26 33 19 40 19 48 19 51 28 52 42Z", fill: down(19, 42, [0, "#dc4450"], [1, "#a92833"]) },
  { d: "M43 27C48 28 52 31 56 34", stroke: "#c62f3a", wide: 6.5 },
  { d: "M55.500 31.500l-2 5", stroke: "#fff", wide: 2.6 },
  { d: oval(58, 35, 2.6), fill: "#3c4a3a" },
  { d: oval(42, 14, 6.4), fill: "#f2c4a2" },
  { d: "M36 14C35 25 40 29 45 28 50 26 50.500 20 48.500 15.500 46 18.500 43.500 16.500 42 17 40 19 37.500 17.500 36 14Z", fill: "#fff" },
  { d: oval(48.2, 14.6, 1.5), fill: "#e99c84" },
  { d: oval(45.8, 13, 0.9), fill: "#1c110a" },
  { d: "M35.500 11C35 3 41 0 46 3 48.500 5 49 8 48.800 10.500Z", fill: "#c62f3a" },
  { d: "M39 3C33 0 27 3 26 9.500", stroke: "#c62f3a", wide: 4.4 },
  { d: oval(25.8, 11, 2.8), fill: "#fff" },
  { d: "M35.500 10.700C40 9 45 9 49 10.800", stroke: "#fff", wide: 3.6 },
  { d: "M3 27C4 45 11 51 24 51H54C66 51 71 44 72 32 66 37 60 37.500 54 37.500H34C24 37.500 19 34 17 27 13 22 7 22 3 27Z", fill: down(23, 51, [0, "#c23340"], [1, "#711a26"]) },
  { d: "M3 27C7 22 13 22 17 27 19 34 24 37.500 34 37.500H54C60 37.500 66 37 72 32", stroke: "#f0c36c", wide: 2 },
  { d: "M22 45C30 41 38 48 46 44 51 42 56 42 60 44", stroke: "#f0c36c", wide: 1.2, faint: 0.75 },
];

const ball = (x: number, y: number, r: number): Shape => ({ d: oval(x, y, r), fill: around(x - 0.32 * r, y - 0.48 * r, 1.7 * r, [0, "#fff"], [0.55, "#dfeaf5"], [1, "#8aa3bd"]) });
const SNOWMAN: Shape[] = [
  { d: oval(200, 103, 27, 3.5), fill: "#0a1626", faint: 0.45 },
  { d: "M180 62l-17-11m5.500 3.500l-1-7M218 62l18-8m-6 2.600l5 4.500", stroke: "#6b4a33", wide: 2.4 },
  ball(199, 85, 20),
  ball(199, 58, 14.5),
  { d: oval(196, 57, 1.5) + oval(196, 63.5, 1.5) + oval(195.5, 79, 1.7), fill: "#2a3644" },
];
const FACE: Shape[] = [
  ball(198, 37, 11),
  { d: oval(192.5, 35, 1.4) + oval(200, 35, 1.4), fill: "#1d2731" },
  { d: "M195.500 37.500l-11 2.600 11 1.400z", fill: "#f08a3c" },
  { d: "M192 42.500q4 3 8.500.4", stroke: "#1d2731", wide: 1.2 },
  { d: oval(203.5, 40, 2), fill: "#f6a5a0", faint: 0.6 },
];
const HAT: Shape[] = [
  { d: "M190.500 27.500V13.500q8.500-3 17 0v14z", fill: "#2b3947" },
  { d: "M190.500 26v-4.500h17V26z", fill: "#c62f3a" },
  { d: "M185.800 26h26.400a1.800 1.800 0 0 1 0 3.600h-26.400a1.800 1.800 0 0 1 0-3.600z", fill: "#34475a" },
  { d: "M191 13.300q8-4 16 0-8 2.400-16 0z", fill: "#fff" },
];
const SCARF: Shape[] = [
  { d: "M186.500 46q12 6 24 0l1 4.600q-13 6-25.500.4z", fill: "#c62f3a" },
  { d: "M206 50l5 15 6-2-5-14.500z", fill: "#a92833" },
  { d: "M211 65l6-2", stroke: "#f0c36c", wide: 1.6 },
];

// ---------------------------------------------------------------- the pictures of them

const STEPS = 24;
const ROOM = 16; // round each picture: legs and antlers reach out of their frame
interface Picture {
  image: OffscreenCanvas;
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Everybody in every pose so far. `sharp`: device px for one unit of the drawing. */
export class Folk {
  private readonly pictures = new Map<string, Picture>();
  constructor(private readonly sharp: number) {}

  private picture(name: string, left: number, top: number, width: number, height: number, work: (to: Paper) => void): Picture {
    let made = this.pictures.get(name);
    if (!made) {
      const [w, h] = [width + 2 * ROOM, height + 2 * ROOM];
      const image = new OffscreenCanvas(Math.ceil(w * this.sharp), Math.ceil(h * this.sharp));
      const to = image.getContext("2d")!;
      to.scale(this.sharp, this.sharp);
      to.translate(ROOM - left, ROOM - top);
      work(to);
      made = { image, left: left - ROOM, top: top - ROOM, width: image.width / this.sharp, height: image.height / this.sharp };
      this.pictures.set(name, made);
    }
    return made;
  }
  private lay(to: Paper, { image, left, top, width, height }: Picture) {
    to.drawImage(image, left, top, width, height);
  }

  /** In units of the drawing: the frame is 64 x 60 from (0, -6). */
  deer(to: Paper, pose: Pose) {
    const step = pose.stride === undefined ? undefined : Math.floor((((pose.stride % 1) + 1) % 1) * STEPS);
    const bow = Math.round(pose.bow * 40) / 40;
    this.lay(to, this.picture(`${pose.who} ${step} ${bow}`, 0, -6, 64, 60, (on) => deer(on, { who: pose.who, bow, stride: step === undefined ? undefined : step / STEPS })));
  }
  /** The frame is 80 x 64 from zero. */
  santa(to: Paper) {
    this.lay(to, this.picture("santa", 0, 0, 80, 64, (on) => paint(on, SANTA)));
  }
  /** The frame is 80 x 106 from (160, 0). `look`: degrees that the head is turned. */
  snowman(to: Paper, look: number) {
    const frame = [160, 0, 80, 106] as const;
    this.lay(to, this.picture("snowman", ...frame, (on) => paint(on, SNOWMAN)));
    part(to, 198, 46, look, () =>
      this.lay(
        to,
        this.picture("face", ...frame, (on) => {
          paint(on, FACE);
          part(on, 199, 27, 7, () => paint(on, HAT));
        }),
      ),
    );
    this.lay(to, this.picture("scarf", ...frame, (on) => paint(on, SCARF)));
  }
}
