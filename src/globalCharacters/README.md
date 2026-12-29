# Global characters

The explorer is defined in `explorer.ts`. This is the single authoring source for its
collider, movement controller, input, movement behavior, model transforms and avatar
camera. Edit this definition to change the explorer in every linked world.

The rendered model is `public/global/characters/explorer.glb`. Its source rig is
`public/global/characters/explorer-source.glb`. The scripts
`scripts/generate-explorer.mjs` and `scripts/generate-explorer-wakeup.mjs` regenerate
the source rig and the rendered model respectively.

Worlds reference the definition with `characterRef: "explorer"`. Self Hunt Rebuild
uses `characterRef: "explorer-fast"` for its faster running speed. Both variants
share the rig and controls. Worlds own the
entity ID, name, position, rotation and world-specific scripts. Loading expands
the reference for editing and simulation. Saving removes the expanded fields and
global stages. Local edits to shared fields are discarded, and the inspector
prevents editing the shared definition through a world.

Both the browser and the headless verification host resolve the same definition.
A missing character ID fails the load explicitly.
