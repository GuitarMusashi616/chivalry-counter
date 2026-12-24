// Which free service carries online play. Both players need the same setting.
//
// Set at build time with VITE_NET_PROVIDERS (comma separated: several are used
// side by side, so one can be down). `?net=local` in the address overrides it
// for a test. To add a service: write a Bus in providers/ and list it here.
import { MultiBus, type Bus } from './bus';
import { LocalBus } from './providers/local';
import { MqttBus } from './providers/mqtt';

const env = import.meta.env as Record<string, string | undefined>;
const list = (s: string | undefined) => (s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

const PUBLIC_BROKERS = 'wss://broker.emqx.io:8084/mqtt,wss://broker.hivemq.com:8884/mqtt,wss://test.mosquitto.org:8081/mqtt';

/** Each provider makes its buses, or none when its settings are missing. */
const PROVIDERS: Record<string, () => Bus[]> = {
  /** Public MQTT brokers: free, no account, no guarantees. */
  mqtt: () => list(env.VITE_MQTT_BROKERS || PUBLIC_BROKERS).map((url) => new MqttBus(url)),
  /** Tabs of one browser. */
  local: () => [new LocalBus()],
};

export function createBus(): Bus {
  const asked = list(new URLSearchParams(location.search).get('net') ?? undefined).filter((p) => PROVIDERS[p]);
  const names = asked.length ? asked : list(env.VITE_NET_PROVIDERS || 'mqtt');
  const buses = names.flatMap((n) => PROVIDERS[n]?.() ?? []);
  if (!buses.length) throw new Error(`Online play is not set up: nothing usable in "${names.join(', ')}"`);
  return buses.length === 1 ? buses[0]! : new MultiBus(buses);
}

/**
 * Matches switch to a direct browser-to-browser connection when they can, which
 * is faster and spares the service above. It does show each player's IP address
 * to the other: VITE_NET_DIRECT=off keeps everything on the relay.
 */
export const DIRECT = env.VITE_NET_DIRECT !== 'off';

export const ICE_SERVERS: RTCIceServer[] = list(env.VITE_STUN || 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478').map((urls) => ({ urls }));
