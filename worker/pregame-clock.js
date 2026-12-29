// Never assign a timezone to a saved provider observation. A zoned offset
// can identify the same instant as UTC, but a local wall clock cannot.
export const zonedTime=value=>typeof value==="string"&&/T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value)?Date.parse(value):NaN;
export const pregameClock=(observedAt,eventStart,capturedAt)=>Number.isSafeInteger(capturedAt)&&
  zonedTime(observedAt)<=capturedAt&&capturedAt<zonedTime(eventStart);
