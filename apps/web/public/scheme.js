// Apply the writer's colour scheme before the page paints, so it never flashes.
// A stored moss reads as Saffron; ink-theme light reads as Paper and dark as Night.
try {
  var names = ["saffron", "paper", "night"];
  var scheme = localStorage.getItem("ink-scheme");
  var legacyTheme = localStorage.getItem("ink-theme");
  if (scheme === "moss") scheme = "saffron";
  if (names.indexOf(scheme) < 0) {
    scheme = legacyTheme === "dark" ? "night" : legacyTheme === "light" ? "paper" : null;
  }
  if (scheme) document.documentElement.dataset.scheme = scheme;
} catch (error) {}
