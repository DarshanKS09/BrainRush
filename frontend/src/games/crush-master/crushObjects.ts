import { OBJECT_CONFIGS, type ObjectConfig, type ObjectType } from './crushMaster.types';

export { OBJECT_CONFIGS, type ObjectConfig, type ObjectType };

export function getObjectConfig(id: ObjectType): ObjectConfig {
  return OBJECT_CONFIGS[id];
}

/** Legacy type kept for backwards compatibility with any old imports. */
export type MaterialRarity = ObjectType;
