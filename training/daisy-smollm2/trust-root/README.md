This directory is the training trust root.

The installed Daisy public key is `daisy-training-root.spki.pem`. Its key id is `daisy-training-root`.
A public key is not a training authorization. Optimizer updates stay blocked until a signed gate for the exact dataset verifies.
A manifest flag, a dashboard status, or a nonempty signature string is not a trusted key.
Do not place a private key here.
