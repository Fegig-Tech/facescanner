import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import {
  FaceScanner,
  type FaceScanResult,
  type ScanFailure,
  type ScanMode,
} from '@fegig-tech/facescanner-react-native';

const MODES: Array<{ mode: ScanMode; title: string; detail: string }> = [
  { mode: 'enroll', title: 'Enroll a face', detail: 'Photos from the left, right and above, plus a frontal photo' },
  { mode: 'authenticate', title: 'Authenticate', detail: 'One random action and a frontal photo' },
  { mode: 'liveness', title: 'Liveness check', detail: 'Three random actions and a frontal photo' },
];

export default function App() {
  const [mode, setMode] = useState<ScanMode | null>(null);
  const [result, setResult] = useState<FaceScanResult | null>(null);
  const [failure, setFailure] = useState<ScanFailure | null>(null);

  const open = (next: ScanMode) => {
    setResult(null);
    setFailure(null);
    setMode(next);
  };

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      <SafeAreaView style={styles.screen}>
        {mode ? (
          <FaceScanner
            mode={mode}
            onComplete={(scan) => {
              setResult(scan);
              setMode(null);
            }}
            onFailure={setFailure}
            onCancel={() => setMode(null)}
            onEvent={(event) => console.log('[facescanner]', event.type)}
            // In a real app, send the scan to your backend here and resolve with its verdict:
            // verify={async (scan) => (await api.verifyFace(scan)).match}
          />
        ) : (
          <ScrollView contentContainerStyle={styles.home}>
            <Text style={styles.heading}>FaceScanner example</Text>
            {MODES.map((item) => (
              <Pressable key={item.mode} style={styles.card} onPress={() => open(item.mode)}>
                <Text style={styles.cardTitle}>{item.title}</Text>
                <Text style={styles.cardDetail}>{item.detail}</Text>
              </Pressable>
            ))}

            {failure ? <Text style={styles.failure}>Last attempt failed: {failure.reason}</Text> : null}

            {result ? (
              <View style={styles.result}>
                <Text style={styles.cardTitle}>
                  {result.mode} complete in {(result.durationMs / 1000).toFixed(1)}s
                </Text>
                <View style={styles.photos}>
                  {result.photos.map((photo) => (
                    <View key={photo.path} style={styles.photo}>
                      <Image source={{ uri: photo.uri }} style={styles.image} />
                      <Text style={styles.caption}>{photo.action ?? 'frontal'}</Text>
                    </View>
                  ))}
                </View>
                <Text style={styles.facts}>
                  {JSON.stringify(
                    {
                      steps: result.steps.map((step) => `${step.action} ${step.durationMs}ms`),
                      timeouts: result.timeouts,
                      restarts: result.restarts,
                      brightness: result.brightness,
                      score: result.score,
                    },
                    null,
                    2,
                  )}
                </Text>
              </View>
            ) : null}
          </ScrollView>
        )}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#FAFAFA' },
  home: { padding: 20 },
  heading: { fontSize: 24, fontWeight: '700', marginBottom: 16, color: '#111111' },
  card: { backgroundColor: '#FFFFFF', borderRadius: 16, padding: 18, marginBottom: 12, borderWidth: 1, borderColor: '#E2E5EA' },
  cardTitle: { fontSize: 17, fontWeight: '600', color: '#111111' },
  cardDetail: { fontSize: 14, color: '#5F6368', marginTop: 4 },
  failure: { color: '#DC2626', marginTop: 4, marginBottom: 12 },
  result: { marginTop: 12 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 },
  photo: { marginRight: 10, marginBottom: 10, alignItems: 'center' },
  image: { width: 96, height: 128, borderRadius: 12, backgroundColor: '#E2E5EA' },
  caption: { fontSize: 12, color: '#5F6368', marginTop: 4 },
  facts: { fontFamily: 'monospace', fontSize: 12, color: '#111111', marginTop: 8 },
});
