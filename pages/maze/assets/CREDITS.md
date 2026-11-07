# Asset credits — maze page

All textures, sprites and props in this directory come from one source:

**Dungeon Crawl 32x32 tiles** (Chris Hamons and the Dungeon Crawl Stone Soup
artists) — <https://opengameart.org/content/dungeon-crawl-32x32-tiles>
License: **CC0 1.0** (public domain dedication), <https://creativecommons.org/publicdomain/zero/1.0/>.
No attribution is required; this file is the courtesy notice.

| directory | files | origin |
| --- | --- | --- |
| `walls/` | `brick_dark`, `brick_brown`, `crystal`, `volcanic`, `sandstone`, `marble`, `lair` | `dc-dngn/wall/` |
| `floors/` | `cobble`, `dirt`, `crystal`, `sand`, `ice`, `grass`, `bog` | `dc-dngn/floor/` |
| `sprites/` | `goblin`, `orc`, `gnoll`, `jelly`, `bat`, `rat` | `dc-mon/` |
| `props/` | `door`, `door_open`, `statue`, `fountain`, `column`, `stairs`, `tree` | `dc-dngn/`, `dc-dngn/gateways/` |

`walls/hedge.png` is generated in-repo from `floors/grass.png` (darkened and
noised) for the outdoor biome; it is a derivative of the same CC0 tile.

Tiles are 32x32 pixels, drawn for an overhead three-quarter view; the maze page
uses them as raycaster textures, which is a use the license permits without
conditions.
