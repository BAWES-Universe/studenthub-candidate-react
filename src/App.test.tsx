import React from 'react';
import { render } from '@testing-library/react';
import App from './App';

test('renders without crashing', async () => {
  const view = render(<App />);
  expect(view.baseElement).toBeDefined();
  view.unmount();
  // ion-app schedules its browser setup on a short timer, and ion-router-outlet
  // reads document while connecting. Let those finish before the test environment closes.
  await new Promise((resolve) => setTimeout(resolve, 50));
});
