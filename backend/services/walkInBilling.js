const MAX_RENTAL_HOURS = 12;
const MAX_RENTAL_MINUTES = MAX_RENTAL_HOURS * 60;

function billableMinutes(startTime, endTime) {
  const elapsed = Math.max(1, Math.ceil((new Date(endTime) - new Date(startTime)) / 60000));
  return Math.min(elapsed, MAX_RENTAL_MINUTES);
}

function billableHours(startTime, endTime) {
  return Math.min(MAX_RENTAL_HOURS, Math.ceil(billableMinutes(startTime, endTime) / 60));
}

function walkInAmount(hourlyRate, startTime, endTime) {
  return Number((Number(hourlyRate) * billableHours(startTime, endTime)).toFixed(2));
}

module.exports = { MAX_RENTAL_HOURS, MAX_RENTAL_MINUTES, billableMinutes, billableHours, walkInAmount };
