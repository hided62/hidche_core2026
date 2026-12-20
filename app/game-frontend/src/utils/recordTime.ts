const recordTimeSuffixPattern = /\d{2}:\d{2}(?:<\/>)?\s*$/u;

/** 출병처럼 문구 끝에 시각을 직접 적는 기록에는 화면이 시각을 다시 붙이지 않는다. */
export const hasRecordTimeSuffix = (text: string): boolean => recordTimeSuffixPattern.test(text);
