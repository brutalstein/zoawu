import type { GroundUse, RoomUse, SiteAct, SitePlan } from "@zoawu/contracts";

type Rule = "public" | "private" | "hostile";
type Building = SitePlan["buildings"][number];
type Person = SitePlan["people"][number];
type Thing = SitePlan["things"][number];

const room = (id: string, name: string, use: RoomUse, area: number, rule: Rule = "public", allows: string[] = [], key = "", storey = 0): Building["rooms"][number] => ({ id, name, use, area, storey, rule, allows, key });
const ground = (id: string, name: string, use: GroundUse, side: SitePlan["grounds"][number]["side"], rule: Rule = "public", allows: string[] = []): SitePlan["grounds"][number] => ({ id, name, use, side, rule, allows });
const stop = (where: string, act: SiteAct, seconds = 40, says = ""): Person["round"][number] => ({ in: where, act, seconds, says });
const LOOKS: Record<string, string> = {
  idris: "man, 58, Arab, tan, broad, short slick hair, short beard", omar: "man, 38, tall, strong, Black, shaved military hair", keller: "man, 44, tall, European, white, short neat hair", ines: "woman, 34, Mediterranean, tan, hair tied back",
  "guard-1": "man, 31, South Asian, short hair", "guard-2": "man, 40, Filipino, stout", "guard-3": "man, 27, Maldivian, stubble", "guard-4": "man, 36, Black, athletic",
  sana: "woman, 26, Maldivian, bun", milo: "man, 29, Mediterranean, curly hair", aida: "woman, 33, Black, short", bruno: "man, 51, Indonesian, heavy", noor: "woman, 30, Southeast Asian, hair tied back", yusuf: "man, 47, Indian, stubble",
  clara: "woman, 45, European, white, shoulder bob", edwin: "man, 52, European, thin hair", mei: "woman, 28, Japanese, long straight hair", rafa: "man, 34, Latin, lean", greta: "woman, 61, European, white, short bob, grey hair", samir: "man, 41, Pakistani", lucy: "woman, 24, tall, African, slim", tom: "man, 37, Black", hana: "woman, 31, Korean, shoulder hair",
};
const person = (id: string, name: string, role: Person["role"], outfit: string, round: Person["round"], more: Partial<Person> = {}): Person => ({ id, name, role, outfit, look: LOOKS[id] ?? "", round, armed: role === "guard", knows: [], carries: [], guards: "", ...more });
const thing = (id: string, name: string, kind: Thing["kind"], where: string, more: Partial<Thing> = {}): Thing => ({ id, name, kind, in: where, by: "", needs: "", does: "", illegal: false, silenced: false, count: 1, says: "", ...more });

const CREW = ["waiter", "housekeeping", "engineer", "chef", "guard", "bodyguard"];
const villa = (id: string, name: string, side: Building["side"], row = 1): Building => ({ id, name, stands: "water", side, roof: "thatch", row, rooms: [room(`${id}-bed`, "Bedroom", "bedroom", 42, "private", ["housekeeping"]), room(`${id}-bath`, "Bathroom", "bathroom", 14, "private", ["housekeeping"])] });

/** One man on a resort of the Maldives: the whole breadth of a plan. */
export const atoll = (): SitePlan => ({
  title: "Still Water",
  briefing: "Idris Vale sells other people's wars from a private island in the Maldives. He signs his last contract today. See to it that he never leaves, and leave as quietly as you came.",
  land: { look: "tropical", size: 560, hills: 0.4, hour: 16, clouds: 0.3, wind: 4 },
  buildings: [
    { id: "pavilion", name: "Arrival Pavilion", stands: "inland", side: "south", roof: "thatch", row: 1, rooms: [
      room("lobby", "Lobby", "lobby", 70), room("lounge", "Lounge", "living", 60), room("restaurant", "Restaurant", "dining", 70),
      room("kitchen", "Kitchen", "kitchen", 45, "private", ["chef", "waiter"]), room("laundry", "Laundry", "laundry", 20, "private", CREW), room("staff-room", "Staff Room", "staff", 28, "private", CREW), room("washroom", "Washroom", "bathroom", 14),
    ] },
    { id: "residence", name: "Vale's Residence", stands: "beach", side: "north", roof: "thatch", row: 1, rooms: [
      room("salon", "Salon", "living", 60, "hostile", ["bodyguard", "waiter"]), room("private-bar", "Private Bar", "bar", 36, "hostile", ["bodyguard", "waiter"]),
      room("pantry", "Pantry", "kitchen", 24, "private", ["waiter", "chef", "bodyguard"]), room("guard-post", "Guard Post", "security", 18, "hostile", ["bodyguard"]),
      room("study", "Study", "office", 40, "hostile", ["bodyguard"], "study-key", 1), room("master", "Master Bedroom", "bedroom", 48, "hostile", ["bodyguard", "housekeeping"], "", 1), room("master-bath", "Master Bathroom", "bathroom", 18, "hostile", ["bodyguard", "housekeeping"], "", 1),
    ] },
    { id: "spa", name: "Lagoon Spa", stands: "beach", side: "east", roof: "thatch", row: 1, rooms: [room("treatment", "Treatment Room", "spa", 45, "private", ["housekeeping"]), room("gym", "Gym", "gym", 45), room("spa-store", "Oil Store", "storage", 14, "private", ["housekeeping", "engineer"])] },
    { id: "works", name: "Works", stands: "inland", side: "west", roof: "flat", row: 1, rooms: [room("control", "Control Room", "security", 22, "private", ["guard", "engineer"], "works-key"), room("workshop", "Workshop", "storage", 40, "private", ["engineer", "guard"]), room("works-staff", "Crew Room", "staff", 28, "private", CREW)] },
    villa("coral", "Coral Villa", "south-east", 7), villa("heron", "Heron Villa", "south-west"), villa("manta", "Manta Villa", "east"),
  ],
  grounds: [
    ground("arrival-dock", "Arrival Dock", "dock", "south"), ground("private-dock", "Private Dock", "dock", "north-west", "private", ["bodyguard", "engineer"]),
    ground("beach", "West Beach", "beach", "west"), ground("pool", "Infinity Pool", "pool", "south-east"), ground("beach-bar", "Beach Bar", "bar", "south-west"),
    ground("terrace", "Sunset Terrace", "dining", "north-east"), ground("palm-garden", "Palm Garden", "garden", "south"), ground("works-yard", "Works Yard", "yard", "west", "private", CREW),
  ],
  outfits: [
    { id: "linen", name: "Linen Suit", look: "a light linen suit, open collar", colour: "#d8cdb8" }, { id: "guest", name: "Guest", look: "resort wear", colour: "#e6d9c6" },
    { id: "waiter", name: "Waiter", look: "white shirt, black trousers", colour: "#f4f4f2" }, { id: "chef", name: "Chef", look: "chef's whites", colour: "#ffffff" },
    { id: "housekeeping", name: "Housekeeping", look: "sand tunic", colour: "#b8a58a" }, { id: "engineer", name: "Engineer", look: "blue overalls", colour: "#35506e" },
    { id: "guard", name: "Resort Guard", look: "navy polo, radio", colour: "#1f2a38" }, { id: "bodyguard", name: "Bodyguard", look: "black suit", colour: "#15171a" }, { id: "vale", name: "Idris Vale", look: "ivory shirt, linen trousers", colour: "#ece6d8" },
  ],
  hero: { name: "Agent Ryan", outfit: "linen", look: "man, 36, European, tall, lean, short neat hair", start: "arrival-dock", start_with: ["silenced-pistol", "wire", "coin"] },
  people: [
    person("idris", "Idris Vale", "target", "vale", [
      stop("salon", "sit", 50, "Nobody signs anything before sunset. Nobody."), stop("private-bar", "drink", 45, "The same again. And do not measure it."), stop("study", "type", 60), stop("treatment", "rest", 70),
      stop("terrace", "eat", 60, "You can hear the reef from here. I paid for that."), stop("private-dock", "phone", 45, "Tell them the price went up this morning."),
    ]),
    person("omar", "Omar Haddad", "guard", "bodyguard", [], { guards: "idris", knows: ["bodyguard"] }),
    person("keller", "Jan Keller", "guard", "bodyguard", [stop("guard-post", "sit", 60), stop("salon", "stand", 40), stop("master", "search", 20)], { carries: ["study-key"] }),
    person("ines", "Ines Duarte", "guard", "bodyguard", [stop("private-dock", "stand", 60), stop("terrace", "stand", 45)]),
    ...["lobby", "beach", "works-yard", "pool"].map((at, i) => person(`guard-${i + 1}`, ["Tariq Naseem", "Paul Reyes", "Hassan Didi", "Leon Marsh"][i]!, "guard", "guard", [stop(at, "stand", 50), stop(["arrival-dock", "beach-bar", "control", "palm-garden"][i]!, "stand", 40)], i === 2 ? { carries: ["works-key"] } : {})),
    person("sana", "Sana Rasheed", "staff", "waiter", [stop("private-bar", "use", 40), stop("pantry", "use", 40, "He sent it back twice yesterday. Twice."), stop("terrace", "stand", 25)]),
    person("milo", "Milo Grant", "staff", "waiter", [stop("beach-bar", "use", 60, "Coconut or rum? Most people say both."), stop("beach", "stand", 20)]),
    person("aida", "Aida Fulu", "staff", "waiter", [stop("restaurant", "stand", 30), stop("kitchen", "use", 30), stop("staff-room", "eat", 40)]),
    person("bruno", "Bruno Lestari", "staff", "chef", [stop("kitchen", "use", 70, "Whoever moved my knives will swim home."), stop("staff-room", "eat", 40)]),
    person("noor", "Noor Shafiu", "staff", "housekeeping", [stop("laundry", "use", 40), stop("treatment", "stand", 30), stop("master", "use", 40)]),
    person("yusuf", "Yusuf Manik", "staff", "engineer", [stop("workshop", "use", 50), stop("works-yard", "valve", 40, "If this pump goes, so does the whole spa."), stop("pool", "valve", 30)]),
    ...([
      ["clara", "Clara Voss", "lounge", "sit", "beach-bar", "drink"], ["edwin", "Edwin Voss", "beach", "rest", "restaurant", "eat"], ["mei", "Mei Tanaka", "pool", "rest", "beach-bar", "talk"], ["rafa", "Rafa Ortiz", "beach-bar", "talk", "pool", "rest"],
      ["greta", "Greta Lind", "lobby", "sit", "palm-garden", "sit"], ["samir", "Samir Aziz", "restaurant", "eat", "arrival-dock", "phone"], ["lucy", "Lucy Bright", "gym", "use", "beach", "rest"], ["tom", "Tom Archer", "palm-garden", "sit", "lounge", "talk"], ["hana", "Hana Kim", "beach", "rest", "lounge", "talk"],
    ] as const).map(([id, name, a, x, b, y]) => person(id, name, "guest", "guest", [stop(a, x, 60), stop(b, y, 50)])),
  ],
  things: [
    thing("silenced-pistol", "Silenced Pistol", "pistol", "arrival-dock", { silenced: true, illegal: true, count: 8 }), thing("wire", "Fibre Wire", "wire", "arrival-dock", { illegal: true }), thing("coin", "Coin", "coin", "arrival-dock", { count: 3 }),
    thing("study-key", "Study Key", "key", "guard-post"), thing("works-key", "Works Key", "key", "works-yard"),
    thing("rat-poison", "Rat Poison", "poison", "workshop", { illegal: true }), thing("sea-urchin", "Urchin Toxin", "poison", "kitchen", { says: "The chef keeps it apart from everything else." }),
    thing("wrench", "Wrench", "tool", "works-staff"), thing("screwdriver", "Screwdriver", "tool", "spa-store"), thing("crowbar", "Crowbar", "tool", "works-yard"),
    thing("spa-schedule", "Spa Schedule", "clue", "lobby", { says: "V., 17:00. Steam and oils. No staff in the room." }), thing("contract", "Vale's Contract", "clue", "study", { says: "Four names. All of them ministers." }), thing("bar-note", "Bar Note", "clue", "pantry", { says: "Mr Vale drinks alone, and always the same." }),
    thing("waiter-clothes", "Waiter's Clothes", "outfit", "staff-room", { does: "waiter" }), thing("engineer-clothes", "Engineer's Overalls", "outfit", "works-staff", { does: "engineer" }), thing("tunic", "Housekeeping Tunic", "outfit", "laundry", { does: "housekeeping" }),
    thing("vale-glass", "Vale's Glass", "trap", "private-bar", { by: "drink", needs: "rat-poison", does: "poison", illegal: true }), thing("vale-dinner", "Vale's Dinner", "trap", "terrace", { by: "eat", needs: "sea-urchin", does: "poison", illegal: true }), thing("steam-valve", "Steam Valve", "trap", "treatment", { by: "rest", needs: "wrench", does: "shock", illegal: true }),
    ...["laundry", "workshop", "treatment", "master", "staff-room", "works-yard", "coral-bed"].map((at) => thing(`${at}-locker`, "Locker", "container", at)),
    thing("arrival-boat", "Arrival Boat", "exit", "arrival-dock"), thing("vale-boat", "Vale's Speedboat", "exit", "private-dock"),
  ],
  stories: [
    { id: "last-order", name: "Last Order", steps: [
      { say: "Find something for his glass", when: "has:rat-poison", who: "", in: "", act: "" }, { say: "Dress as a waiter", when: "wears:waiter", who: "", in: "", act: "" },
      { say: "Pour it at the private bar", when: "used:vale-glass", who: "idris", in: "private-bar", act: "drink" }, { say: "Let him drink", when: "dead:idris", who: "", in: "", act: "" },
    ] },
    { id: "full-steam", name: "Full Steam", steps: [
      { say: "Find a wrench", when: "has:wrench", who: "", in: "", act: "" }, { say: "Dress as housekeeping", when: "wears:housekeeping", who: "", in: "", act: "" },
      { say: "Open the valve in the treatment room", when: "used:steam-valve", who: "idris", in: "treatment", act: "rest" }, { say: "Let him lie down", when: "dead:idris", who: "", in: "", act: "" },
    ] },
  ],
  goals: [{ id: "kill-vale", say: "Eliminate Idris Vale", when: "dead:idris", optional: false }, { id: "take-contract", say: "Take the contract", when: "has:contract", optional: true }, { id: "leave", say: "Leave the island", when: "left", optional: false }],
});
