/**
 * Stand-in for the props the generators place by name, on a copy that has no art pack: a chest still gets an
 * asset path (under ASSET_BASE, so the map draws it as a plain stand-in and requests nothing). See
 * site-art-stub/assetManifest.ts for how the `@site-art/*` alias picks between this stub and the real list.
 */

export const CHEST_ASSET_PATHS: readonly [string, string] = ['objects/chest', 'objects/chest'];
