function updateClock() {
    const now = new Date();

    document.getElementById("clock").textContent =
        now.toLocaleTimeString("en-GB");
}

setInterval(updateClock, 1000);

updateClock();
