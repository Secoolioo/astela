import * as v from 'valibot';

/** A color that people chose, as `#rrggbb`. */
const Hex = v.pipe(v.string(), v.regex(/^#[0-9a-f]{6}$/i));

/**
 * The background of the new tab page: none, one color, a gradient of two, or an image that
 * the browser copied into the profile, by its file name there. Every start reads it with the
 * settings, while the contracts of the page load with its first request.
 */
export const NewTabBackground = v.variant('kind', [
  v.strictObject({ kind: v.literal('none') }),
  v.strictObject({ kind: v.literal('color'), color: Hex }),
  v.strictObject({ kind: v.literal('gradient'), from: Hex, to: Hex }),
  v.strictObject({
    kind: v.literal('image'),
    file: v.pipe(v.string(), v.regex(/^background-[0-9a-f]{16}\.(?:png|jpg|webp|gif|avif)$/)),
  }),
]);

/** The background of the new tab page. */
export type NewTabBackground = v.InferOutput<typeof NewTabBackground>;
