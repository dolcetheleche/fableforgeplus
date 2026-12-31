import { describe, expect, it } from "vitest";
import { addInOrder, isSorted, sortTracks } from "@/lib/trackOrder";

const list = (...titles: string[]) => titles.map((title) => ({ title }));
const titles = (tracks: { title?: string }[]) => tracks.map((t) => t.title);

describe("sortTracks", () => {
  it("puts a reversed album in order", () => {
    expect(titles(sortTracks(list("14 Schlaflied", "02 Katze", "01 Titelsong", "10 Pizzatag")))).toEqual([
      "01 Titelsong", "02 Katze", "10 Pizzatag", "14 Schlaflied",
    ]);
  });

  it("counts numbers properly", () => {
    expect(titles(sortTracks(list("10 z", "9 a", "1 m", "2 b")))).toEqual(["1 m", "2 b", "9 a", "10 z"]);
    expect(titles(sortTracks(list("Track 10", "track 2", "Track 1")))).toEqual(["Track 1", "track 2", "Track 10"]);
  });

  it("puts numbers before letters and sorts names A to Z", () => {
    expect(titles(sortTracks(list("Zoo", "Äpfel", "Bär", "0 Intro")))).toEqual(["0 Intro", "Äpfel", "Bär", "Zoo"]);
  });

  it("does not change the list it is given", () => {
    const original = list("2", "1");
    sortTracks(original);
    expect(titles(original)).toEqual(["2", "1"]);
  });
});

describe("addInOrder", () => {
  it("sorts new files", () => {
    expect(titles(addInOrder([], list("03", "02", "01")))).toEqual(["01", "02", "03"]);
  });

  it("merges into a list that is still in order", () => {
    expect(titles(addInOrder(list("03", "04"), list("02", "01")))).toEqual(["01", "02", "03", "04"]);
  });

  it("leaves an order the user arranged alone", () => {
    expect(titles(addInOrder(list("03", "01"), list("05", "02")))).toEqual(["03", "01", "02", "05"]);
  });
});

describe("isSorted", () => {
  it("recognizes ordered lists", () => {
    expect(isSorted([])).toBe(true);
    expect(isSorted(list("1", "2", "10"))).toBe(true);
    expect(isSorted(list("2", "1"))).toBe(false);
  });
});
