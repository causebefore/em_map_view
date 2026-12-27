import type { MapModule } from '../parser/types';

export function moduleFlashSize(module: MapModule, formatType: string): number {
  return module.code + module.ro_data + (formatType === 'IAR' ? 0 : module.rw_data);
}

export function moduleRamSize(module: MapModule, formatType: string): number {
  return module.rw_data + (formatType === 'IAR' ? 0 : module.zi_data);
}
