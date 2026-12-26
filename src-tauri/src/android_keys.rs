//! The password store on Android.
//!
//! The `keyring` crate has no store for Android. Left alone it uses a stand-in for tests that
//! forgets each secret at once: no mail could be fetched, and the key of the mail database would
//! be lost. This gives it a real one, where Android's Keystore holds the key that encrypts the
//! secrets. The rest of the app keeps calling `keyring::Entry` as on a computer.

use std::any::Any;
use std::sync::Arc;

use android_native_keyring_store::by_store::Store;
use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi};
use keyring::{Error, Result};
use keyring_core::api::CredentialStoreApi;

/// Must run before the first secret is read. On an error the app must not go on: it would lose what it saves.
pub fn use_keystore() -> Result<()> {
    let store = Store::new().map_err(translated)?;
    keyring::set_default_credential_builder(Box::new(Keystore(store)));
    Ok(())
}

struct Keystore(Arc<Store>);

impl CredentialBuilderApi for Keystore {
    fn build(&self, _target: Option<&str>, service: &str, user: &str) -> Result<Box<Credential>> {
        Ok(Box::new(Secret(self.0.build(service, user, None).map_err(translated)?)))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

#[derive(Debug)]
struct Secret(keyring_core::Entry);

impl CredentialApi for Secret {
    fn set_secret(&self, secret: &[u8]) -> Result<()> {
        self.0.set_secret(secret).map_err(translated)
    }

    fn get_secret(&self) -> Result<Vec<u8>> {
        self.0.get_secret().map_err(translated)
    }

    fn delete_credential(&self) -> Result<()> {
        self.0.delete_credential().map_err(translated)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}

/// "There is no such secret" must stay recognisable: a new database key is made only then.
fn translated(error: keyring_core::Error) -> Error {
    match error {
        keyring_core::Error::NoEntry => Error::NoEntry,
        keyring_core::Error::NoStorageAccess(e) => Error::NoStorageAccess(e),
        other => Error::PlatformFailure(Box::new(other)),
    }
}
