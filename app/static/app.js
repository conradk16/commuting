const map = L.map("map").setView([40.7128, -74.006], 12);

const baseTiles = L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenStreetMap contributors",
    maxZoom: 19,
}).addTo(map);

const transitOverlay = L.tileLayer("https://{s}.tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png", {
    attribution: "&copy; OpenRailwayMap",
    maxZoom: 19,
    opacity: 0.5,
}).addTo(map);

L.control.layers(null, { "Rail/Subway lines": transitOverlay }).addTo(map);

let resultsLayer = L.layerGroup().addTo(map);

const form = document.getElementById("destinations-form");
const destList = document.getElementById("destinations-list");
const addBtn = document.getElementById("add-destination");
const submitBtn = document.getElementById("submit-btn");
const btnText = submitBtn.querySelector(".btn-text");
const spinner = submitBtn.querySelector(".spinner");
const status = document.getElementById("status");

addBtn.addEventListener("click", addRow);
form.addEventListener("submit", handleSubmit);

// Setup autocomplete on the initial input
setupAutocomplete(destList.querySelector(".address-input"));

// Close all autocomplete dropdowns when clicking outside
document.addEventListener("click", (e) => {
    if (!e.target.closest(".autocomplete-wrapper")) {
        document.querySelectorAll(".autocomplete-list").forEach((el) => el.remove());
    }
});

function setupAutocomplete(input) {
    let debounceTimer = null;
    const wrapper = input.closest(".autocomplete-wrapper");

    input.addEventListener("input", () => {
        clearTimeout(debounceTimer);
        const query = input.value.trim();
        if (query.length < 2) {
            removeDropdown(wrapper);
            return;
        }
        debounceTimer = setTimeout(() => fetchSuggestions(query, input, wrapper), 300);
    });

    input.addEventListener("keydown", (e) => {
        const list = wrapper.querySelector(".autocomplete-list");
        if (!list) return;
        const items = list.querySelectorAll("li");
        const active = list.querySelector(".active");
        if (e.key === "ArrowDown") {
            e.preventDefault();
            const next = active ? active.nextElementSibling || items[0] : items[0];
            items.forEach((li) => li.classList.remove("active"));
            next.classList.add("active");
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            const prev = active ? active.previousElementSibling || items[items.length - 1] : items[items.length - 1];
            items.forEach((li) => li.classList.remove("active"));
            prev.classList.add("active");
        } else if (e.key === "Enter" && active) {
            e.preventDefault();
            active.click();
        } else if (e.key === "Escape") {
            removeDropdown(wrapper);
        }
    });
}

async function fetchSuggestions(query, input, wrapper) {
    try {
        const resp = await fetch(`/api/autocomplete?text=${encodeURIComponent(query)}`);
        if (!resp.ok) return;
        const results = await resp.json();
        renderDropdown(results, input, wrapper);
    } catch {}
}

function renderDropdown(results, input, wrapper) {
    removeDropdown(wrapper);
    if (results.length === 0) return;
    const ul = document.createElement("ul");
    ul.className = "autocomplete-list";
    for (const r of results) {
        const li = document.createElement("li");
        li.textContent = r.formatted;
        li.addEventListener("click", () => {
            input.value = r.formatted;
            removeDropdown(wrapper);
        });
        ul.appendChild(li);
    }
    wrapper.appendChild(ul);
}

function removeDropdown(wrapper) {
    const existing = wrapper.querySelector(".autocomplete-list");
    if (existing) existing.remove();
}

function addRow() {
    const row = document.createElement("div");
    row.className = "destination-row";
    row.innerHTML = `
        <div class="autocomplete-wrapper">
            <input type="text" class="address-input" placeholder="Destination address" required autocomplete="off">
        </div>
        <div class="minutes-wrap">
            <input type="number" class="minutes-input" min="5" max="120" value="30" required>
            <span class="minutes-label">min</span>
        </div>
        <label class="bike-label"><input type="checkbox" class="bike-checkbox"> Bike</label>
        <button type="button" class="btn-remove" title="Remove">&times;</button>
    `;
    row.querySelector(".btn-remove").addEventListener("click", () => {
        row.remove();
        updateRemoveButtons();
    });
    destList.appendChild(row);
    updateRemoveButtons();
    const input = row.querySelector(".address-input");
    setupAutocomplete(input);
    input.focus();
}

function updateRemoveButtons() {
    const rows = destList.querySelectorAll(".destination-row");
    rows.forEach((row) => {
        row.querySelector(".btn-remove").disabled = rows.length <= 1;
    });
}

// Wire up the initial remove button
destList.querySelector(".btn-remove").addEventListener("click", function () {
    if (destList.querySelectorAll(".destination-row").length > 1) {
        this.closest(".destination-row").remove();
        updateRemoveButtons();
    }
});

function showStatus(msg, type) {
    status.textContent = msg;
    status.className = `status ${type}`;
    status.classList.remove("hidden");
}

function hideStatus() {
    status.classList.add("hidden");
}

function setLoading(loading) {
    submitBtn.disabled = loading;
    btnText.textContent = loading ? "Searching..." : "Find home zones";
    spinner.classList.toggle("hidden", !loading);
}

async function handleSubmit(e) {
    e.preventDefault();
    hideStatus();

    const rows = destList.querySelectorAll(".destination-row");
    const destinations = [];
    for (const row of rows) {
        const address = row.querySelector(".address-input").value.trim();
        const maxMinutes = parseInt(row.querySelector(".minutes-input").value, 10);
        const bike = row.querySelector(".bike-checkbox").checked;
        if (!address) continue;
        destinations.push({ address, max_minutes: maxMinutes, bike });
    }

    if (destinations.length === 0) {
        showStatus("Please enter at least one destination.", "error");
        return;
    }

    setLoading(true);
    resultsLayer.clearLayers();

    try {
        const resp = await fetch("/api/find-homes", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ destinations }),
        });

        if (!resp.ok) {
            const err = await resp.json();
            throw new Error(err.detail || "Request failed");
        }

        const geojson = await resp.json();
        renderResults(geojson);
    } catch (err) {
        showStatus(err.message, "error");
    } finally {
        setLoading(false);
    }
}

function renderResults(geojson) {
    resultsLayer.clearLayers();

    const hasIntersection = geojson.properties?.has_intersection;
    const bounds = L.latLngBounds();

    // Render individual isochrones first (underneath)
    const isochrones = geojson.features.filter((f) => f.properties.type === "isochrone");
    for (const feature of isochrones) {
        const layer = L.geoJSON(feature, {
            style: {
                color: feature.properties.color,
                weight: 2,
                fillColor: feature.properties.color,
                fillOpacity: 0.1,
                dashArray: "6 4",
            },
        });
        layer.bindTooltip(
            `${feature.properties.destination} (${feature.properties.max_minutes} min, ${feature.properties.mode})`,
            { sticky: true }
        );
        layer.addTo(resultsLayer);
        bounds.extend(layer.getBounds());
    }

    // Render intersection on top
    const intersection = geojson.features.find((f) => f.properties.type === "intersection");
    if (intersection) {
        const layer = L.geoJSON(intersection, {
            style: {
                color: "#27ae60",
                weight: 3,
                fillColor: "#2ecc71",
                fillOpacity: 0.35,
            },
        });
        layer.bindTooltip("Reachable from all destinations", { sticky: true });
        layer.addTo(resultsLayer);
        bounds.extend(layer.getBounds());
    }

    // Render destination markers
    const markers = geojson.features.filter((f) => f.properties.type === "marker");
    for (const feature of markers) {
        const [lon, lat] = feature.geometry.coordinates;
        const marker = L.marker([lat, lon]);
        marker.bindPopup(
            `<strong>${feature.properties.name}</strong><br>${feature.properties.max_minutes} min commute`
        );
        marker.addTo(resultsLayer);
        bounds.extend([lat, lon]);
    }

    if (bounds.isValid()) {
        map.fitBounds(bounds, { padding: [30, 30] });
    }

    if (!hasIntersection && isochrones.length >= 2) {
        showStatus(
            "No overlapping area found. Try increasing commute times or choosing closer destinations.",
            "warning"
        );
    } else if (hasIntersection) {
        showStatus(
            "Green area shows locations within commute range of all destinations.",
            "success"
        );
    }
}
