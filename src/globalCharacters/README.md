# Global characters

The explorer is defined in `explorer.ts`. This is the single authoring source for its
collider, movement controller, input, movement behavior, model transforms and avatar
camera. Edit this definition to change the explorer in every linked world.

The rendered model is `public/global/characters/explorer.glb`. Its source rig is
`public/global/characters/explorer-source.glb`. The scripts
`scripts/generate-explorer.mjs` and `scripts/generate-explorer-wakeup.mjs` regenerate
the source rig and the rendered model respectively.

Worlds reference the definition with `characterRef: "explorer"`. Self Hunt Rebuild
uses `characterRef: "explorer-fast"` for its faster running speed. Worlds own
placement, scale, lock state and scripts. The Inspector marks shared characters and
allows editing their properties and behavior. Edits are shared by placements of
the same character within the project and are preserved when the project is saved.

**Save to shared library** explicitly writes the selected character's current
definition to `sharedCharacterDefinitions.json` through the development server.
This overrides the built-in definition for future loads of linked characters.
Projects with saved local copies retain those copies. Static deployments cannot
write the library. Transformer IDs can also be shared with other entities in a
project, so editing a shared stage affects those entities in that project.

Both the browser and the headless verification host resolve the same definition.
A missing character ID fails the load explicitly.

## Reusable guards

Use **Entities → Add character** in Builder to insert an Explorer or a guard into
any world. The placement stores a `characterRef` and resolves the shared model,
collider, camera and manual controls in both the editor and headless runtime.

Guard definitions and model paths live in `guards.ts`. Manual controls live in
`guardControls.ts`. Foundry and Nox use W/S to move and A/D to turn. The
surveyor uses the same movement controls. Space triggers the sentinel's strike.
For the Nox vine, hold Space to reach and grip, then release to throw. The maintenance drone also uses the up/down
arrows to change altitude. The tracked hauler uses Shift for boost, arrow keys
for its arm and Space to grip or release. Select the avatar with +/− in Play
when the Game HUD is visible. World-specific patrols and attacks remain owned
by the world.

After regenerating guard models in the example-world assets, run
`node scripts/sync-guard-models.mjs` to update the shared copies. The Foundry
and Nox generators and `scripts/generate-robot-variants.mjs` own the geometry.
`scripts/install-playable-guards.py` updates the example's controls and model
references while retaining its patrols and attacks.
