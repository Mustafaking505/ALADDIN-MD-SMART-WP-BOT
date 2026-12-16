import React, { useMemo, useState } from "react";
import { Play, Search } from "lucide-react";
import { COMMAND_CATALOG, type CommandCatalogItem } from "../data/commandCatalog";

interface CommandCatalogViewProps {
  onRunCommand: (command: string) => void;
}

const CATEGORIES = [
  "All",
  "Ultra Pro",
  "Mega Pro",
  "Download",
  "Anime",
  "MiNi Reactor",
  "Image Studio",
  "AudioSticker",
  "Fun & Attitude",
  "Illusionist",
  "Sound FX",
  "RPG Tools",
  "Studio FX",
  "Heavy & Dev",
  "Music",
  "Audio",
  "AI",
  "Media",
  "Social",
  "Internet",
  "Fun & Games",
  "Islamic",
  "Group & Privacy",
  "Automation",
  "System",
  "VIP & User",
  "Owner & Admin",
] as const;

export const CommandCatalogView: React.FC<CommandCatalogViewProps> = ({
  onRunCommand,
}) => {
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("All");

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return COMMAND_CATALOG.filter((item) => {
      const catOk = category === "All" || item.category === category;
      const searchOk =
        !q ||
        item.command.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q);
      return catOk && searchOk;
    });
  }, [search, category]);

  return (
    <div className="space-y-6 max-w-5xl w-full mx-auto">
      <div className="p-5 rounded-2xl glass-panel space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">
              Command Directory ({filtered.length} commands)
            </h2>
            <p className="text-xs text-slate-400">
              Click Run on any command to test it directly in the live Bot Console
            </p>
          </div>
          <div className="relative w-full md:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search commands..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl glass-input text-sm text-white focus:outline-none focus:border-emerald-400/60"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategory(cat)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
                category === cat
                  ? "glass-cta-btn text-white"
                  : "btn-3d-obsidian text-slate-300 hover:text-white"
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="scroll-3d-section rounded-2xl glass-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/10 bg-black/30 text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">Command</th>
                <th className="py-3 px-4 font-medium">Category</th>
                <th className="py-3 px-4 font-medium">Description</th>
                <th className="py-3 px-4 font-medium">Access</th>
                <th className="py-3 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-sm">
              {filtered.map((item: CommandCatalogItem) => (
                <tr key={`${item.category}-${item.command}`} className="hover:bg-white/[0.03]">
                  <td className="py-3 px-4 font-mono text-xs text-emerald-300 whitespace-nowrap">
                    {item.syntax}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                    {item.category}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-300 max-w-md">
                    {item.description}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-400 whitespace-nowrap">
                    {item.tier}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onRunCommand(item.example)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl btn-3d-obsidian text-xs font-semibold text-emerald-200 hover:text-white cursor-pointer"
                    >
                      <Play className="w-3 h-3" />
                      Run
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
