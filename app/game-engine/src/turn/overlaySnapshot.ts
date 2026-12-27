// 예약 명령의 패치는 기존 위치를 유지하고 새 항목만 끝에 붙인다.
// 조회마다 전체 Map을 복제하지 않고 최종 값만 한 번 복사한다.
export const snapshotWithOverrides = <K, V>(
    base: ReadonlyMap<K, V>,
    overrides: ReadonlyMap<K, V> | undefined,
    copy: (value: V) => V,
    matches?: (value: Readonly<V>) => boolean
): V[] => {
    if (!overrides?.size && !matches) return Array.from(base.values(), copy);

    const result: V[] = [];
    const append = (value: V) => {
        if (!matches || matches(value)) result.push(copy(value));
    };
    if (!overrides?.size) {
        for (const value of base.values()) append(value);
        return result;
    }
    for (const [key, value] of base) append(overrides.get(key) ?? value);
    for (const [key, value] of overrides) {
        if (!base.has(key)) append(value);
    }
    return result;
};
