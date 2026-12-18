// Fills the page's [data-spaces] slot with a picker when the signed-in person is in more than one space.
(async () => {
  const slot = document.querySelector("[data-spaces]");
  if (!slot) return;
  const local = location.hostname === "localhost" && location.port === "8787";
  const API = local ? "http://localhost:8788/day35/api" : "/day35/api";

  const response = await fetch(`${API}/spaces`).catch(() => null);
  if (!response?.ok) return;
  const { spaces } = await response.json();
  if (spaces.length < 2) return;

  const select = document.createElement("select");
  select.setAttribute("aria-label", "Switch space");
  select.style.cssText = "font: inherit; color: inherit; background: transparent; border: 1px solid var(--faint, currentColor); border-radius: 18px; min-height: 36px; padding: 0 12px; max-width: 100%;";
  for (const space of spaces) {
    const option = new Option(space.role === "owner" ? space.name : `${space.name} (member)`, space.id, space.current, space.current);
    select.append(option);
  }
  const current = select.value;

  select.addEventListener("change", async () => {
    select.disabled = true;
    const switched = await fetch(`${API}/spaces/${encodeURIComponent(select.value)}`, { method: "POST" }).catch(() => null);
    if (switched?.ok) return location.reload();
    select.value = current;
    select.disabled = false;
    alert("Couldn't switch spaces just now. Try again, or sign out and back in.");
  });

  slot.replaceChildren(select);
  slot.hidden = false;
})();
