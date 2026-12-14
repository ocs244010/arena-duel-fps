// Playable maps offered in the menu (the host picks; the guest receives the map name in the WELCOME handshake).
export const MAPS = [
  { id: 'arena_duel', title: 'クロスファイア', blurb: '吹き抜けが2つ、ジャンプパッドあり' },
  { id: 'yard', title: 'コンテナヤード', blurb: '屋外の港。コンテナで3本の道に分かれ、木箱に隠れて撃ち合う' },
  { id: 'corridor', title: 'オフィス', blurb: '屋内。壁と扉で区切られた部屋と廊下、机に隠れて撃ち合う' },
  { id: 'prism', title: 'ルインズ', blurb: '屋外の遺跡。柱と低い壁が散らばり、階段で登れる高台がある' },
  { id: 'lava_spire', title: '溶岩の塔', blurb: '溶岩の穴の真ん中に塔が立つ4段の立体マップ。ジャンプパッド3つで塔の上や高台へ飛べる' },
  { id: 'tight_deck', title: 'メカデッキ', blurb: '小さな部屋が階段でぐるっとつながる狭めの基地。ワープ装置とジャンプパッドで近道できる' },
  { id: 'quarry', title: '倉庫', blurb: 'デュエル向けの2階建て。1階の倉庫と2階の通路・橋がつながり、吹き抜けで上下から撃ち合える' },
];
export const DEFAULT_MAP = 'arena_duel';
