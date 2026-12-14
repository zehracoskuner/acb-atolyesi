import { Redirect, useLocalSearchParams } from 'expo-router';

export default function LegacyPlotRoute() {
  const { workId } = useLocalSearchParams<{ workId: string }>();
  return <Redirect href={{ pathname: '/studio/[id]', params: { id: workId } }}/>;
}
