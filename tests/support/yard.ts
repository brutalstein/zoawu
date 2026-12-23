import { MissionSchema } from "@zoawu/contracts";

/** A small walled yard with a house in it: one target, a bodyguard, a guard, a cook, and three ways to do it. */
export const yard = () => MissionSchema.parse({
  title: "The Yard",
  place: "yard",
  briefing: "Viktor Sorel keeps his ledger in the house. End him and leave through the gate.",
  hero: { person: "agent", name: "The Agent", outfit: "suit" },
  start: { at: [-1800, 0, 0], yaw: 0 },
  start_with: ["pistol", "wire", "coins"],
  outfits: [
    { id: "suit", name: "Suit", look: "a dark suit", colour: "#22252b" },
    { id: "guard", name: "Guard", look: "a black polo and slacks", colour: "#1d3a5c" },
    { id: "cook", name: "Cook", look: "chef whites", colour: "#e8e4da" },
    { id: "linen", name: "Linen", look: "a cream linen suit", colour: "#c9a56b" },
  ],
  zones: [
    { id: "garden", name: "Garden", at: [0, 0, 0], size: [4000, 4000, 600], rule: "public", allows: [] },
    { id: "house", name: "House", at: [900, 0, 0], size: [1200, 1200, 400], rule: "private", allows: ["guard", "cook"] },
    { id: "office", name: "Office", at: [1250, 350, 0], size: [500, 500, 400], rule: "hostile", allows: ["guard"] },
  ],
  spots: [
    { id: "bar", at: [-300, 900, 0], yaw: 90, act: "drink" },
    { id: "terrace", at: [200, -900, 0], yaw: -90, act: "phone" },
    { id: "desk", at: [1250, 350, 0], yaw: 0, act: "type" },
    { id: "gate", at: [-1500, 500, 0], yaw: 180, act: "stand" },
    { id: "door", at: [150, 250, 0], yaw: 180, act: "stand", blends: ["guard"] },
    { id: "stove", at: [700, -350, 0], yaw: -90, act: "valve", blends: ["cook"] },
    { id: "bench", at: [-700, -1000, 0], yaw: 0, act: "sit" },
    { id: "chat", at: [-600, -900, 0], yaw: 180, act: "talk" },
  ],
  people: [
    { id: "viktor", name: "Viktor Sorel", role: "target", outfit: "linen", route: [{ spot: "bar", seconds: 25, says: "Another one. And colder this time." }, { spot: "terrace", seconds: 20 }, { spot: "desk", seconds: 30 }] },
    { id: "bodyguard", name: "Dragan", role: "guard", outfit: "guard", route: [], armed: true, guards: "viktor", knows: ["guard"] },
    { id: "guard-gate", name: "Guard", role: "guard", outfit: "guard", route: [{ spot: "gate", seconds: 30 }, { spot: "door", seconds: 30 }], armed: true, carries: ["office-key"] },
    { id: "cook", name: "Cook", role: "staff", outfit: "cook", route: [{ spot: "stove", seconds: 40 }, { spot: "bar", seconds: 8 }] },
    { id: "guest-a", name: "Guest", role: "guest", outfit: "suit", route: [{ spot: "bench", seconds: 60 }] },
    { id: "guest-b", name: "Guest", role: "guest", outfit: "suit", route: [{ spot: "chat", seconds: 60 }] },
  ],
  things: [
    { id: "pistol", name: "Silenced pistol", kind: "pistol", at: [-1800, 0, 0], silenced: true },
    { id: "wire", name: "Fibre wire", kind: "wire", at: [-1800, 0, 0] },
    { id: "coins", name: "Coins", kind: "coin", at: [-1800, 0, 0], count: 3 },
    { id: "rat-poison", name: "Rat poison", kind: "poison", at: [500, -480, 90], illegal: true },
    { id: "office-key", name: "Office key", kind: "key", at: [-1500, 500, 0] },
    { id: "glass", name: "Viktor's glass", kind: "trap", at: [-300, 990, 100], needs: "rat-poison", does: "poison", spot: "bar", illegal: true },
    { id: "office-door", name: "Office door", kind: "door", at: [1000, 350, 0], needs: "office-key" },
    { id: "freezer", name: "Freezer", kind: "container", at: [420, 420, 0] },
    { id: "ledger", name: "Ledger", kind: "clue", at: [1350, 350, 90], illegal: true, says: "Names, dates, sums. It is all here." },
    { id: "way-out", name: "Gate", kind: "exit", at: [-1900, 600, 0] },
  ],
  stories: [
    { id: "one-for-the-road", name: "One for the Road", steps: [
      { say: "Find something in the kitchen that does not belong in a drink.", when: "has:rat-poison" },
      { say: "Doctor the glass at the bar.", when: "used:glass", then: { person: "viktor", spot: "bar" } },
    ] },
  ],
  paths: [{ a: [-1800, 0, 0], b: [0, 0, 0], wide: 200 }],
  goals: [
    { id: "viktor", say: "Eliminate Viktor Sorel", when: "dead:viktor" },
    { id: "ledger", say: "Take the ledger", when: "has:ledger", optional: true },
    { id: "leave", say: "Leave the yard", when: "left" },
  ],
});
