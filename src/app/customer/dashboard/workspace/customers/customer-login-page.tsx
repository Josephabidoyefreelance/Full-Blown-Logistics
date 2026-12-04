'use client';

import { useEffect } from 'react';

export default function CustomerLoginPage() {
  useEffect(() => {
    window.location.replace('/customer/login');
  }, []);

  return null;
}