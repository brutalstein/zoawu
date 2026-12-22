import type { Paper } from "./folk";

/** The ground in px over the lower edge. */
export const ground = (x: number, width: number) => 40 + 16 * Math.sin((x / width) * 5.2 + 0.7) + 7 * Math.sin((x / width) * 13 + 2);

/** Hills, firs and a hut with light in it. Dark enough to read over. */
export function paintLand(to: Paper, width: number, tall: number) {
  to.clearRect(0, 0, width, tall);
  const hill = (height: (x: number) => number, top: string, low: string) => {
    to.beginPath();
    to.moveTo(0, tall);
    for (let x = 0; x <= width + 8; x += 8) to.lineTo(x, tall - height(x));
    to.lineTo(width, tall);
    const light = to.createLinearGradient(0, tall - 95, 0, tall);
    light.addColorStop(0, top);
    light.addColorStop(1, low);
    to.fillStyle = light;
    to.fill();
  };
  const far = (x: number) => 72 + 18 * Math.sin((x / width) * 4 + 3.4) + 5 * Math.sin((x / width) * 17);
  // The same wood each time.
  let seed = 11;
  const random = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
  const wood = (count: number, from: number, until: number, size: readonly [number, number], foot: (x: number) => number, dark: string, snow: string) => {
    for (let i = 0; i < count; i++) {
      const x = width * (from + (until - from) * ((i + random() * 0.9) / count));
      fir(to, x, tall - foot(x) + 3, size[0] + (size[1] - size[0]) * random(), dark, snow);
    }
  };
  hill(far, "#1c3044", "#101c2a");
  wood(Math.round(width / 46), 0, 1, [16, 30], far, "#13242f", "#2c465c");
  const near = (x: number) => ground(x, width);
  wood(5, 0.015, 0.11, [44, 78], (x) => near(x) + 4, "#17302f", "#7f9db6");
  wood(3, 0.185, 0.25, [36, 58], (x) => near(x) + 4, "#17302f", "#7f9db6");
  wood(3, 0.955, 1, [46, 74], (x) => near(x) + 4, "#17302f", "#7f9db6");
  hill(near, "#4a6680", "#1d2f43");
  hut(to, width * 0.148, tall - near(width * 0.148) + 4);
}

function fir(to: Paper, x: number, foot: number, tall: number, dark: string, snow: string) {
  to.fillStyle = "#1d1712";
  to.fillRect(x - tall * 0.035, foot - tall * 0.12, tall * 0.07, tall * 0.14);
  for (let i = 0; i < 4; i++) {
    const [low, high, half] = [foot - tall * (0.08 + i * 0.2), foot - tall * (0.42 + i * 0.195), tall * (0.27 - i * 0.055)];
    to.fillStyle = dark;
    to.beginPath();
    to.moveTo(x, high);
    to.quadraticCurveTo(x + half * 0.35, (low + high) / 2, x + half, low);
    to.quadraticCurveTo(x, low + tall * 0.045, x - half, low);
    to.quadraticCurveTo(x - half * 0.35, (low + high) / 2, x, high);
    to.fill();
    // Snow lies on the side that the light comes from.
    to.fillStyle = snow;
    to.beginPath();
    to.moveTo(x, high);
    to.quadraticCurveTo(x - half * 0.35, (low + high) / 2, x - half, low);
    to.quadraticCurveTo(x - half * 0.45, low - tall * 0.03, x - half * 0.12, low - tall * 0.09);
    to.quadraticCurveTo(x - half * 0.1, (low + high) / 2, x, high);
    to.fill();
  }
}

function hut(to: Paper, x: number, foot: number) {
  to.save();
  to.translate(x, foot);
  const warm = to.createRadialGradient(2, -10, 0, 2, -10, 46);
  warm.addColorStop(0, "rgb(255 186 92 / 0.34)");
  warm.addColorStop(1, "rgb(255 186 92 / 0)");
  to.fillStyle = warm;
  to.fillRect(-46, -56, 96, 92);
  to.fillStyle = "#3a261b";
  to.fillRect(-19, -20, 38, 21);
  to.strokeStyle = "rgb(0 0 0 / 0.28)";
  for (let y = -16; y < 0; y += 4) {
    to.beginPath();
    to.moveTo(-19, y);
    to.lineTo(19, y);
    to.stroke();
  }
  to.fillStyle = "#5e463a";
  to.fillRect(8, -42, 6, 14);
  to.fillStyle = "#c9dbea";
  to.fillRect(7, -44, 8, 3);
  to.beginPath();
  to.moveTo(-25, -18);
  to.quadraticCurveTo(-12, -30, 0, -40);
  to.quadraticCurveTo(12, -30, 25, -18);
  to.quadraticCurveTo(12, -21, 0, -31);
  to.quadraticCurveTo(-12, -21, -25, -18);
  to.fill();
  to.fillStyle = "#ffc873";
  to.fillRect(-14, -14, 9, 8);
  to.fillRect(9, -14, 6, 8);
  to.fillStyle = "#5b3420";
  to.fillRect(-2, -14, 8, 15);
  to.strokeStyle = "#3a261b";
  to.beginPath();
  to.moveTo(-9.5, -14);
  to.lineTo(-9.5, -6);
  to.moveTo(-14, -10);
  to.lineTo(-5, -10);
  to.stroke();
  to.restore();
}
