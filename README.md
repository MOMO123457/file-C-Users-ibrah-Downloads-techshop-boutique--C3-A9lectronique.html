# TechShop

## Lancer le site en local

Le site doit être lancé avec son serveur Node.js, pas avec Live Server :

```sh
npm start
```

Ouvre ensuite `http://localhost:3000`. Pour vérifier le calcul des prix et de la livraison :

```sh
npm test
```

Le panier applique 1 € de livraison sous 50 € d’achat et la livraison gratuite dès 50 €. Les montants sont calculés côté serveur à partir du catalogue, et non à partir des prix envoyés par le navigateur.

## Configurer PayPal en mode test

1. Crée une application REST **Sandbox** dans le tableau de bord développeur PayPal.
2. Dans les variables d’environnement du serveur, configure `PAYPAL_ENV=sandbox`, `PAYPAL_CLIENT_ID` et `PAYPAL_CLIENT_SECRET` avec les identifiants Sandbox.
3. Lance le serveur et effectue des achats de test avec un compte acheteur Sandbox.

Ne mets jamais `PAYPAL_CLIENT_SECRET` dans `index.html`, dans Git ou dans le chat. Le Client ID est envoyé au navigateur par le serveur ; le secret reste côté serveur.

## Déployer sur Render

1. Envoie le projet sur ton dépôt GitHub.
2. Dans Render, crée un **Web Service** relié à ce dépôt.
3. Choisis l’environnement Node, la commande de build `npm install` et la commande de démarrage `npm start`.
4. Dans **Environment**, ajoute les variables PayPal Sandbox ci-dessus, puis déploie.
5. Teste le paiement Sandbox avant toute mise en ligne commerciale.

Le mode réel n’est pas activé par défaut. Pour l’activer plus tard, il faut configurer les identifiants **Live** dans les paramètres secrets de Render et définir `PAYPAL_ENV=live`. Avant cela, vérifie les produits, les prix, les informations légales, les retours et les règles de livraison.
