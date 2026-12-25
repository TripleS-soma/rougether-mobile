// 방문자 화면에서만 쓰는 참조. 상품 ID나 인벤토리 ID로 저장하지 않는다.
const PREFIX = 'room-art:';

// 공개 결과물만 허용한다. 사진 원본(private/), 외부 URL, 경로 이동은 제외한다.
function isItemArt(key: string) {
  return /^items\/(?:[a-z0-9_-]+\/)+[a-z0-9_-][a-z0-9_.-]*\.(?:png|webp|jpe?g)$/i.test(key);
}

export function roomArtId(key?: string | null) {
  return key && isItemArt(key) ? PREFIX + key : null;
}

export function roomArtKey(id?: string | null) {
  if (!id?.startsWith(PREFIX)) return undefined;
  const key = id.slice(PREFIX.length);
  return isItemArt(key) ? key : undefined;
}
