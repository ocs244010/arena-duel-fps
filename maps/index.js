// Playable maps offered in the menu (the host picks; the guest receives the map name in the WELCOME handshake).
export const MAPS = [
  { id: 'arena_duel', title: 'クロスファイア', blurb: '吹き抜けが2つ、ジャンプパッドあり' },
  { id: 'yard', title: 'コンテナヤード', blurb: '屋外の港。コンテナで3本の道に分かれ、木箱に隠れて撃ち合う' },
  { id: 'corridor', title: 'オフィス', blurb: '屋内。壁と扉で区切られた部屋と廊下、机に隠れて撃ち合う' },
  { id: 'prism', title: 'ルインズ', blurb: '屋外の遺跡。柱と低い壁が散らばり、階段で登れる高台がある' },
];
export const DEFAULT_MAP = 'arena_duel';
