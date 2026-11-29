import { mount, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
import { Mac } from "nook-native";

function App() {
  const version = signal("Reading macOS version…");
  void Mac.systemVersion().then(
    value => version.set("macOS " + value),
    error => version.set(String(error)),
  );
  return <View class="flex-1 items-center justify-center bg-background">
    <Text class="text-lg text-foreground">{version()}</Text>
  </View>;
}

mount(() => <Window id="main" title="Nook">{App}</Window>);
