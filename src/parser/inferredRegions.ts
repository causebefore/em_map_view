import type { MemoryRegion } from './types';

function nextPow2(value: number, minSize: number): number {
  let size = minSize;
  while (size < value) {
    size *= 2;
  }
  return size;
}

export function createInferredRegions(flashUsed: number | undefined, ramUsed: number | undefined): MemoryRegion[] {
  const regions: MemoryRegion[] = [];
  if (flashUsed !== undefined) {
    regions.push({
      name: 'FLASH',
      origin: 0x08000000,
      length: nextPow2(flashUsed, 0x10000),
      used: flashUsed,
      attributes: 'rx'
    });
  }
  if (ramUsed !== undefined) {
    regions.push({
      name: 'RAM',
      origin: 0x20000000,
      length: nextPow2(ramUsed, 0x8000),
      used: ramUsed,
      attributes: 'rwx'
    });
  }
  return regions;
}
