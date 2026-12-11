import { View } from 'react-native';
import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Colors } from '../../constants/theme';
import { useAuthStore } from '../../stores/auth';
import { canManage, canSeeFinance } from '../../lib/roles';
import { SyncBanner } from '../../components/SyncBanner';
import { useSalesQueueStatus } from '../../lib/useOfflineSync';
import { NewVersionBanner } from '../../components/NewVersionBanner';

export default function TabsLayout() {
  const role = useAuthStore((s) => s.user?.role);
  // The sync bar sits right under the version strip when it shows, so the strip must not paint over it.
  const { pending, rejected } = useSalesQueueStatus();
  const syncBarShowing = pending > 0 || rejected.length > 0;
  // ACCOUNTANT is not a manager but still needs the money tiles (expenses, day
  // close); the Manage screen itself filters the grid down for them.
  const showManage = canManage(role) || canSeeFinance(role);

  return (
    <View style={{ flex: 1 }}>
    <NewVersionBanner overlap={!syncBarShowing} />
    <SyncBanner />
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: Colors.primary,
        tabBarInactiveTintColor: Colors.textSecondary,
        tabBarStyle: {
          backgroundColor: Colors.card,
          borderTopColor: Colors.border,
          paddingBottom: 4,
          height: 60,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '500',
        },
      }}
    >
      <Tabs.Screen
        name="pos"
        options={{
          title: 'POS',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="bag" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="sales"
        options={{
          title: 'Sales',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="list" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="customers"
        options={{
          title: 'Customers',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="people" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="manage"
        options={{
          title: 'Manage',
          // Hidden entirely for cashiers/waiters — they never see or reach it.
          href: showManage ? undefined : null,
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="cube" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="reports"
        options={{
          title: 'Reports',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="bar-chart" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="settings" size={size} color={color} />
          ),
        }}
      />
    </Tabs>
    </View>
  );
}
