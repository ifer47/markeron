/**
 * Stylus is inside the digitizer's hover range and not touching the surface.
 *
 * Windows keeps delivering pen moves for a couple of centimetres after lift.
 * Hover is the sample with no buttons held and no pressure. A driver that
 * forgets the tip bit still reports pressure while the nib is down, and a
 * barrel or eraser chord keeps a button bit set — neither of those is hover.
 * A light touch may report pressure 0 while the tip button is down.
 */
export function isAirPenSample(sample: { pointerType?: string; buttons: number; pressure?: number }): boolean {
  const pressure = sample.pressure ?? 0
  return sample.pointerType === 'pen' && sample.buttons === 0 && !(pressure > 0)
}
