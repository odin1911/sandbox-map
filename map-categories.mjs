export const SURFACE_CATEGORIES = ['chess', 'variant', 'poi', 'resource', 'boss', 'wormhole', 'entry', 'treeguard', 'waterplant', 'cattail', 'event', 'npc', 'turret', 'panflute'];
export const CAVE_CATEGORIES = ['poi', 'entry', 'wormhole', 'resource', 'boss', 'ruins', 'cavecamp'];
const CAVE_PREFABS = new Set(['cave_exit', 'ancient_altar', 'ancient_altar_broken', 'archive_orchestrina_main', 'archive_portal', 'toadstool_cap', 'atrium_gate', 'minotaur_ruinsrespawner_inst', 'lamassu_spawner', 'tentacle_pillar_hole', 'tentacle_pillar', 'pandoraschest', 'rabbithouse', 'monkeybarrel', 'hutch_fishbowl', 'grotto_pool_big', 'ruins_statue_mage', 'ruins_statue_head', 'ruins_statue_mage_nogem', 'bishop_nightmare', 'knight_nightmare', 'rook_nightmare', 'sacred_chest', 'moleshop1']);
const SURFACE_PREFABS = new Set(['multiplayer_portal', 'pigking', 'hermithouse_construction1', 'oasislake', 'moonbase', 'roc_altar', 'cookiecutter_spawner', 'dragonfly_spawner', 'antlion_spawner', 'crabking_spawner', 'moose_nesting_ground_sandbox', 'leif', 'waterplant', 'waterplant_spawner_rough', 'cattail_plant', 'baobab', 'springaloe', 'oasis_cactus', 'lavae_sandbox_summer', 'lightturret', 'panflute']);
const CAVE_TILES = new Set([13, 14, 15, 16, 17, 18, 20, 22, 24, 25, 45, 46, 151, 154, 155, 156, 163]);

export function worldType(model) {
  if (model?.worldType === 'cave' || model?.worldType === 'surface') return model.worldType;
  const entities = model?.entities || [];
  if (entities.some(p => CAVE_PREFABS.has(p.prefab)) && !entities.some(p => p.prefab === 'multiplayer_portal')) return 'cave';
  if (entities.some(p => SURFACE_PREFABS.has(p.prefab))) return 'surface';
  const tiles = model?.tiles;
  if (tiles && tiles.length) {
    let hasOcean = false, hasCaveTile = false;
    for (let i = 0; i < tiles.length; i++) {
      if (tiles[i] >= 201) { hasOcean = true; break; }
      if (CAVE_TILES.has(tiles[i])) hasCaveTile = true;
    }
    if (!hasOcean && hasCaveTile) return 'cave';
  }
  return 'surface';
}

export function categoriesForWorld(type) {
  return type === 'cave' ? [...CAVE_CATEGORIES] : [...SURFACE_CATEGORIES];
}

export function namesForWorld(profile, group, type) {
  return [...new Set(Object.entries(profile.selected).filter(([prefab,item]) =>
    (item.group === 'part' ? 'chess' : item.group) === group &&
    (type === 'cave' ? CAVE_PREFABS.has(prefab) || ['ark_portal','ark_portal_sandbox'].includes(prefab) : !CAVE_PREFABS.has(prefab))
  ).map(([,item]) => item.label))];
}
