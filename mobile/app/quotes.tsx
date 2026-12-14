import { Redirect } from 'expo-router';

export default function Quotes() {
  return <Redirect href={{ pathname: '/profile', params: { tab: 'quotes' } }}/>;
}
