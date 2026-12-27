import { BadRequestException } from "@nestjs/common";

/** A positive whole number, as a path writes it. */
const NUMBER_FORMAT = /^[1-9]\d*$/;

/** The largest number of an event: Postgres stores it in 32 bits. */
const EVENT_NUMBER_MAX = 2 ** 31 - 1;

/** The number of an event in a path; 400 unless the store can have it. */
export function eventNumberOf(value: string): number {
  const number = Number(value);
  const isEventNumber = NUMBER_FORMAT.test(value) && number <= EVENT_NUMBER_MAX;
  if (!isEventNumber) {
    throw new BadRequestException();
  }
  return number;
}
