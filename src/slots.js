export const timeZone = "Africa/Johannesburg";
export const openingHour = 10;
export const closingHour = 18;
const bookingDays = 7;

const localFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  hourCycle: "h23",
});

export function studioTime(now) {
  const parts = {};

  for (const part of localFormatter.formatToParts(now)) {
    parts[part.type] = part.value;
  }

  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
  };
}

export function bookableDates(today) {
  // Use UTC to add calendar days to the date label. The label itself is a
  // Johannesburg date, so the visitor's computer zone never changes it.
  const date = new Date(`${today}T00:00:00Z`);
  const dates = [];

  for (let day = 0; day < bookingDays; day += 1) {
    dates.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }

  return dates;
}

export function isOpeningHour(hour) {
  return Number.isInteger(hour) && hour >= openingHour && hour < closingHour;
}

export function slotHasStarted(date, hour, localTime) {
  return date === localTime.date && hour <= localTime.hour;
}

export function describeSlots(date, localTime, reservedHours) {
  const reserved = new Set(reservedHours);
  const slots = [];

  for (let hour = openingHour; hour < closingHour; hour += 1) {
    let status = "available";

    if (reserved.has(hour)) {
      status = "reserved";
    } else if (slotHasStarted(date, hour, localTime)) {
      status = "past";
    }

    slots.push({ hour, status });
  }

  return slots;
}
