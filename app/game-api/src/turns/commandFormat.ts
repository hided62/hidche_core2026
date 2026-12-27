// 기존 명령표에서 비용은 ko-KR, 장수·장비·숙련 수치는 서버 기본 locale을 쓴다.
// 같은 형식을 반복하는 수천 건의 옵션에 NumberFormat 인스턴스를 공유한다.
export const formatCommandNumber = new Intl.NumberFormat().format;
export const formatCommandCost = new Intl.NumberFormat('ko-KR').format;

export const plainLegacyInfo = (value: string): string =>
    value
        .replace(/<br\s*\/?>/giu, ' · ')
        .replace(/<[^>]+>/gu, '')
        .replace(/\s+/gu, ' ')
        .trim();
