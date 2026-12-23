import { formatClassTime, weeklySchedule } from "./schedule";

const studioTime = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});
const dateLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", weekday: "short", month: "short", day: "numeric"
});

const holidayClosures = new Set(["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-31"]);

export function upcomingTrialClasses(now = new Date()) {
  const [date, time] = studioTime.format(now).split(" ");
  const programs = ["Kenpo Karate", "Muay Thai", "Wing Chun"];
  return Array.from({ length: 8 }, (_, offset) => {
    const day = new Date(date + "T00:00:00Z");
    day.setUTCDate(day.getUTCDate() + offset);
    const isoDate = day.toISOString().slice(0, 10);
    if (holidayClosures.has(isoDate)) return [];
    const schedule = weeklySchedule[(day.getUTCDay() + 6) % 7];
    return schedule.slots.flatMap(slot => {
      const group = slot.cls.startsWith("Jr. ") ? "kids" : "teens-adults";
      const saturday = schedule.day === "Saturday";
      const program = programs.find(name => slot.cls.endsWith(name === "Kenpo Karate" ? "Kenpo" : name));
      if ((!program && !saturday) || (offset === 0 && slot.start <= time)) return [];
      return (saturday ? programs : [program!]).map(program => ({
        id: isoDate + "T" + slot.start + "|" + group + "|" + program,
        group,
        program,
        label: dateLabel.format(day) + " · " + formatClassTime(slot.start, slot.end) + " ET · " + (saturday ? (group === "kids" ? "Jr. Sparring" : "Open Mat") + " (interest: " + program + ")" : program)
      }));
    });
  }).flat();
}

export function trialClassGroup(dob: string, classDate: string) {
  const age = Number(classDate.slice(0, 4)) - Number(dob.slice(0, 4)) -
    Number(classDate.slice(5) < dob.slice(5));
  return age < 12 ? "kids" : "teens-adults";
}

export function trialClassEligible(dob: string, slot: { id: string; group: string }) {
  const classDate = slot.id.slice(0, 10);
  if (holidayClosures.has(classDate)) return false;
  const age = Number(classDate.slice(0, 4)) - Number(dob.slice(0, 4)) - Number(classDate.slice(5) < dob.slice(5));
  if (!Number.isInteger(age) || age < 4 || age > 110 || slot.group !== trialClassGroup(dob, classDate)) return false;
  const time = slot.id.slice(11, 16);
  if (slot.group === "teens-adults") return time === "19:00" || time === "10:30";
  return time === "09:30" || (time === "17:00" && age <= 6) || (time === "18:00" && age >= 6);
}
