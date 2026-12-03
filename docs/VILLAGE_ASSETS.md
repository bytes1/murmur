# Village asset credits

Murmur serves eight local, textureless GLBs by Quaternius. Both source packs are released under [CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/). The GLBs are the community conversions from [Quaternius Showcase, pinned revision](https://github.com/trebeljahr/quaternius-showcase/tree/e47a86cdc6a7c57ea8c8e515602953da2e24c50e/public/glb). The showcase code license is separate. The village includes the model files only.

| Original pack | Files | Triangles per source model |
| --- | --- | --- |
| [Quaternius Medieval Village Pack](https://quaternius.com/packs/medievalvillage.html) | `House_1.glb`, `House_2.glb`, `House_4.glb` | 5,758 / 7,162 / 3,024 |
| [Quaternius Medieval Village Pack](https://quaternius.com/packs/medievalvillage.html) | `MarketStand_1.glb`, `Mill.glb` | 1,548 / 8,126 |
| [Quaternius Ultimate Nature Pack](https://quaternius.com/packs/ultimatenature.html) | `PineTree_2.glb`, `CommonTree_3.glb`, `BirchTree_3.glb` | 1,681 / 1,584 / 1,730 |

The eight files total 2,068,168 bytes. The client loads them with the 3D scene, fits each model to a consistent ground origin and unit height, combines its primitives into an instanced draw, and bakes material colors into vertex attributes. Runtime recoloring adjusts roof, vegetation, and window tones. Distant pines use original simplified geometry. The files are served from `apps/web/public/models/village/`.

Terrain, water, landmark architecture, market gardens, procedural materials, and character outfits are authored in the repository. The supplied image informed composition, palette, and environmental details.
