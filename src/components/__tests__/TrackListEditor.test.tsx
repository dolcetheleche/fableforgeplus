import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { open } from "@tauri-apps/plugin-dialog";
import { TrackListEditor } from "@/components/TrackListEditor";
import type { Track } from "@/lib/schemas";

vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (_command: string, args: { filename: string }) => `/library/${args.filename}`),
}));
vi.mock("@/hooks/useAudioPlayer", () => ({
  useAudioPlayer: () => ({ play: vi.fn(), isPlaying: () => false, isLoading: () => false }),
}));

function setup(tracks: Track[]) {
  const onChange = vi.fn<(tracks: Track[]) => void>();
  render(<TrackListEditor tracks={tracks} collectionId="c" characterId="x" onChange={onChange} />);
  return onChange;
}

describe("TrackListEditor", () => {
  it("adds files in order, each with its own audio", async () => {
    // The macOS file picker can return them in reverse
    vi.mocked(open).mockResolvedValue(["/m/10 c.mp3", "/m/02 b.mp3", "/m/01 a.mp3"] as never);
    const onChange = setup([]);
    fireEvent.click(screen.getByText("Add Files"));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const added = onChange.mock.calls[0]![0];
    expect(added.map((t) => t.title)).toEqual(["01 a", "02 b", "10 c"]);
    for (const track of added) expect(track.local_path).toContain(`${track.title}.mp3`);
  });

  it("offers to sort a list that is out of order", () => {
    const onChange = setup([{ title: "14" }, { title: "2" }, { title: "1" }]);
    fireEvent.click(screen.getByText("Sort"));
    expect(onChange.mock.calls[0]![0].map((t) => t.title)).toEqual(["1", "2", "14"]);
  });

  it("hides the sort button when there is nothing to sort", () => {
    setup([{ title: "1" }, { title: "2" }]);
    expect(screen.queryByText("Sort")).toBeNull();
  });
});
