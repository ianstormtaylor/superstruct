import crypto from 'node:crypto'

// Vite uses getRandomValues at startup. Node 16 only exposes it on webcrypto.
if (!crypto.getRandomValues) {
  const { webcrypto } = crypto
  crypto.getRandomValues = webcrypto.getRandomValues.bind(webcrypto)
}

export default {}
