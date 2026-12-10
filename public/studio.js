import { request } from "./api.js";

const gearGrid = document.querySelector("#gear-grid");
const gearTemplate = document.querySelector("#gear-template");
const filters = document.querySelector("#filters");
const resultCount = document.querySelector("#result-count");
const catalogStatus = document.querySelector("#catalog-status");
const catalogMessage = document.querySelector("#catalog-message");
const retryCatalog = document.querySelector("#retry-catalog");

const bookingDialog = document.querySelector("#booking-dialog");
const bookingsDialog = document.querySelector("#bookings-dialog");
const bookingTitle = document.querySelector("#booking-title");
const dates = document.querySelector("#dates");
const slots = document.querySelector("#slots");
const slotsMessage = document.querySelector("#slots-message");
const selection = document.querySelector("#selection");
const reserveButton = document.querySelector("#reserve-slot");
const bookingMessage = document.querySelector("#booking-message");
const closeBooking = document.querySelector("#close-booking");
const bookingCount = document.querySelector("#booking-count");
const bookingsStatus = document.querySelector("#bookings-status");
const bookingList = document.querySelector("#booking-list");
const toast = document.querySelector("#toast");

const weekday = new Intl.DateTimeFormat("en-ZA", { weekday: "short", timeZone: "UTC" });
const shortDate = new Intl.DateTimeFormat("en-ZA", {
  weekday: "short", day: "numeric", month: "short", timeZone: "UTC",
});

let catalog;
let filter = "all";
let equipment;
let selectedDate;
let selectedHour = null;
let saving = false;
let slotsRequest = 0;
let bookingsRequest = 0;
let toastTimer;

function displayDate(date) {
  // The server already worked out the studio's dates. Format the label as-is.
  return new Date(`${date}T12:00:00Z`);
}

function hoursText(hour) {
  return `${hour}:00–${hour + 1}:00`;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toastTimer = setTimeout(() => { toast.textContent = ""; }, 5500);
}

function renderEquipment() {
  if (!catalog) {
    return;
  }

  const visible = catalog.equipment.filter((item) => filter === "all" || item.category === filter);
  resultCount.textContent = `${visible.length} ${visible.length === 1 ? "item" : "items"}`;
  gearGrid.replaceChildren();

  for (const item of visible) {
    const card = gearTemplate.content.firstElementChild.cloneNode(true);
    card.querySelector(".gear-photo").classList.add(`photo-${item.id}`);
    card.querySelector(".gear-category").textContent = item.category;
    card.querySelector("h3").textContent = item.name;
    card.querySelector(".gear-description").textContent = item.description;

    const button = card.querySelector("button");
    button.setAttribute("aria-label", `View times for ${item.name}`);
    button.addEventListener("click", () => openBooking(item));
    gearGrid.append(card);
  }
}

async function loadCatalog() {
  gearGrid.setAttribute("aria-busy", "true");
  catalogStatus.hidden = false;
  retryCatalog.hidden = true;
  catalogMessage.textContent = "Loading equipment…";

  try {
    catalog = await request("/api/catalog");
    renderEquipment();
    catalogStatus.hidden = true;
  } catch {
    catalogMessage.textContent = "Could not load the equipment. Try again.";
    retryCatalog.hidden = false;
  } finally {
    gearGrid.setAttribute("aria-busy", "false");
  }
}

filters.addEventListener("click", (event) => {
  const button = event.target.closest("[data-filter]");
  if (!button) {
    return;
  }

  filter = button.dataset.filter;
  for (const choice of filters.querySelectorAll("button")) {
    choice.setAttribute("aria-pressed", String(choice === button));
  }
  renderEquipment();
});

retryCatalog.addEventListener("click", loadCatalog);

function openBooking(item) {
  equipment = item;
  selectedDate = catalog.firstDate;
  bookingTitle.textContent = item.name;
  bookingMessage.textContent = "";
  renderDates();
  bookingDialog.showModal();
  loadSlots();
}

function renderDates() {
  dates.replaceChildren();

  for (const date of catalog.dates) {
    const day = displayDate(date);
    const button = document.createElement("button");
    button.className = "choice";
    button.type = "button";
    button.dataset.date = date;
    button.setAttribute("aria-label", shortDate.format(day));
    button.setAttribute("aria-pressed", String(date === selectedDate));

    const dayName = document.createElement("small");
    dayName.textContent = date === catalog.dates[0] ? "Today" : weekday.format(day);
    const dayNumber = document.createElement("strong");
    dayNumber.textContent = String(day.getUTCDate());
    button.append(dayName, dayNumber);
    dates.append(button);
  }
}

dates.addEventListener("click", (event) => {
  const button = event.target.closest("[data-date]");
  if (!button || saving || selectedDate === button.dataset.date) {
    return;
  }

  selectedDate = button.dataset.date;
  bookingMessage.textContent = "";
  for (const choice of dates.querySelectorAll("button")) {
    choice.setAttribute("aria-pressed", String(choice === button));
  }
  loadSlots();
});

function updateSelection() {
  reserveButton.disabled = selectedHour === null || saving;
  selection.textContent = "Choose an available time.";
  if (selectedHour !== null) {
    selection.textContent = `${shortDate.format(displayDate(selectedDate))} · ${hoursText(selectedHour)}`;
  }
}

async function loadSlots() {
  // A slower response for the previous date must not replace the current one.
  const requestId = ++slotsRequest;
  selectedHour = null;
  updateSelection();
  slots.replaceChildren();
  slotsMessage.textContent = "Checking available hours…";

  try {
    const result = await request(`/api/equipment/${equipment.id}/availability?date=${selectedDate}`);
    if (requestId !== slotsRequest || !bookingDialog.open) {
      return;
    }

    slotsMessage.textContent = "";
    if (result.slots.every((slot) => slot.status !== "available")) {
      slotsMessage.textContent = "No hours left on this date. Choose another day.";
    }

    for (const slot of result.slots) {
      const button = document.createElement("button");
      button.className = "choice";
      button.type = "button";
      button.dataset.hour = slot.hour;
      button.setAttribute("aria-pressed", "false");
      button.textContent = `${slot.hour}:00`;
      button.disabled = slot.status !== "available";

      if (button.disabled) {
        const status = document.createElement("small");
        status.textContent = slot.status === "reserved" ? "Booked" : "Passed";
        button.append(status);
      }
      slots.append(button);
    }
  } catch {
    if (requestId === slotsRequest && bookingDialog.open) {
      slotsMessage.textContent = "Could not check hours. Choose a different date or try again.";
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "button button-outline";
      retry.textContent = "Retry availability";
      retry.addEventListener("click", loadSlots);
      slots.append(retry);
    }
  }
}

slots.addEventListener("click", (event) => {
  const button = event.target.closest("[data-hour]");
  if (!button || button.disabled || saving) {
    return;
  }

  selectedHour = Number(button.dataset.hour);
  bookingMessage.textContent = "";
  for (const choice of slots.querySelectorAll("[data-hour]")) {
    choice.setAttribute("aria-pressed", String(choice === button));
  }
  updateSelection();
});

function setSaving(isSaving) {
  saving = isSaving;
  closeBooking.disabled = isSaving;
  reserveButton.textContent = isSaving ? "Reserving…" : "Reserve slot";
  updateSelection();
}

async function startGuestSession() {
  const start = () => request("/api/session", { method: "POST" });

  // Two newly opened tabs should share one guest cookie.
  if (navigator.locks) {
    await navigator.locks.request("backline-guest", start);
    return;
  }

  await start();
}

document.querySelector("#booking-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (saving || selectedHour === null) {
    return;
  }

  setSaving(true);
  bookingMessage.textContent = "";

  try {
    await startGuestSession();
    await request("/api/bookings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId: equipment.id, date: selectedDate, hour: selectedHour }),
    });
    bookingDialog.close();
    showToast(`${equipment.name} booked. See My bookings for details.`);
    loadBookingCount();
  } catch (error) {
    bookingMessage.textContent = error.message;
    if (error.code === "slot_taken" || error.code === "slot_started") {
      await loadSlots();
    }
  } finally {
    setSaving(false);
  }
});

closeBooking.addEventListener("click", () => bookingDialog.close());
bookingDialog.addEventListener("cancel", (event) => {
  if (saving) {
    event.preventDefault();
  }
});

async function loadBookingCount() {
  try {
    const { bookings } = await request("/api/bookings");
    bookingCount.textContent = bookings.length;
  } catch {
    // The bookings panel displays the error and offers another attempt.
  }
}

function renderBooking(booking) {
  const row = document.createElement("li");
  const info = document.createElement("div");
  const name = document.createElement("strong");
  name.textContent = booking.name;
  const time = document.createElement("p");
  time.className = "booked-time";
  time.textContent = `${shortDate.format(displayDate(booking.date))} · ${hoursText(booking.hour)}`;
  info.append(name, time);

  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "button button-outline";
  cancel.textContent = "Cancel";
  cancel.setAttribute("aria-label", `Cancel ${booking.name}, ${time.textContent}`);
  cancel.addEventListener("click", async () => {
    cancel.disabled = true;
    try {
      await request(`/api/bookings/${booking.id}`, { method: "DELETE" });
      await loadBookings("Booking cancelled.");
      if (bookingsDialog.open) {
        document.querySelector("#close-bookings").focus();
      }
    } catch (error) {
      bookingsStatus.textContent = error.message;
      cancel.disabled = false;
    }
  });

  row.append(info, cancel);
  return row;
}

async function loadBookings(message = "") {
  const requestId = ++bookingsRequest;
  bookingList.replaceChildren();
  bookingsStatus.textContent = "Loading bookings…";

  try {
    const { bookings } = await request("/api/bookings");
    if (requestId !== bookingsRequest) {
      return;
    }

    bookingCount.textContent = bookings.length;
    bookingsStatus.textContent = message;
    if (bookings.length === 0) {
      bookingsStatus.textContent = `${message ? message + " " : ""}You have no upcoming bookings.`;
    }

    bookingList.replaceChildren(...bookings.map(renderBooking));
  } catch {
    if (requestId === bookingsRequest) {
      bookingsStatus.textContent = "Could not load bookings. Close and reopen to try again.";
    }
  }
}

document.querySelector("#open-bookings").addEventListener("click", () => {
  bookingsDialog.showModal();
  loadBookings();
});
document.querySelector("#close-bookings").addEventListener("click", () => bookingsDialog.close());

loadCatalog();
loadBookingCount();
