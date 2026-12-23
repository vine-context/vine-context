### `vine example` leaves out Relate's writer markers

The example stores no longer ship the `.cypherlite.writer` files that Relate leaves while a store is open for writing, and `vine example` skips them when it copies a store. (The `.cypherlite.lock` files stay: they are part of the store, and it won't open without them.)
