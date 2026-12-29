//! Two pretend sites for tests: the first sends everything on to the second, which writes down
//! what it was told. The second goes by another name, as one name at home is one computer whatever
//! the port. All keys are made up.

use axum::{
    body::Bytes,
    http::{HeaderMap, StatusCode, Uri},
    Router,
};
use std::sync::{Arc, Mutex};

pub(crate) struct Sites {
    pub(crate) first: String,
    /// Each request to the second site: address, headers and body as one text.
    told: Arc<Mutex<Vec<String>>>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}

impl Drop for Sites {
    fn drop(&mut self) {
        self.tasks.iter().for_each(tokio::task::JoinHandle::abort);
    }
}

async fn serve(router: Router) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let site = format!("http://{}", listener.local_addr().unwrap());
    let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    (site, task)
}

impl Sites {
    pub(crate) async fn start(status: u16, kind: &'static str, answer: &'static str) -> Self {
        let told = Arc::new(Mutex::new(Vec::new()));
        let heard = told.clone();
        let (second, there) = serve(Router::new().fallback(
            move |uri: Uri, headers: HeaderMap, body: Bytes| async move {
                let body = String::from_utf8_lossy(&body);
                heard
                    .lock()
                    .unwrap()
                    .push(format!("{uri}\n{headers:?}\n{body}"));
                ([("content-type", kind)], answer)
            },
        ))
        .await;
        let second = second.replace("127.0.0.1", "localhost");
        let (first, here) = serve(Router::new().fallback(move || async move {
            let status = StatusCode::from_u16(status).unwrap();
            (status, [("location", format!("{second}/there"))])
        }))
        .await;
        Self {
            first,
            told,
            tasks: vec![there, here],
        }
    }

    /// What the second site was told, after checking that it was asked and heard no secret.
    pub(crate) fn told_nothing_of(&self, secrets: &[&str]) -> Vec<String> {
        let told = self.told.lock().unwrap().clone();
        assert!(!told.is_empty(), "the second site was never asked");
        for one in &told {
            for secret in secrets {
                assert!(
                    !one.contains(secret),
                    "the second site heard {secret:?}: {one}"
                );
            }
            let named = format!("\"referer\": \"{}/\"", self.first);
            assert!(
                !one.contains("\"referer\"") || one.contains(&named),
                "more than the name: {one}"
            );
        }
        told
    }

    pub(crate) fn never_asked(&self) {
        assert_eq!(*self.told.lock().unwrap(), Vec::<String>::new());
    }
}

/// An address with nobody behind it.
pub(crate) async fn nobody() -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    format!("http://{}", listener.local_addr().unwrap())
}
