// The made-up shop with the price of the moment. index.html is the same page as a plain file.
export const PRICES = ['24.00', '18.00'];

export const shopPage = (price) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Red wooden train | Santa's Toy Shop (demo)</title>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"Product","name":"Red wooden train","offers":{"@type":"Offer","price":"${price}","priceCurrency":"USD","availability":"https://schema.org/InStock"}}
</script>
<style>
body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#2b1a12;background:#fbf4e8}
main{max-width:36rem;margin:0 auto;padding:48px 24px}
h1{font-size:28px;line-height:36px;margin:0 0 8px}
.price{font-size:40px;line-height:52px;font-weight:600;margin:24px 0;font-variant-numeric:tabular-nums}
.note{color:#6b5347;border-top:1px solid #e3d5bf;padding-top:16px;margin-top:48px}
</style>
</head>
<body>
<main>
<p>Santa's Toy Shop (demo)</p>
<h1>Red wooden train</h1>
<p>Three carriages, beech wood, wheels that turn. For ages 3 and up.</p>
<p class="price">Now $${price}</p>
<p class="note">This is a made-up shop for the WantNote demo. Nothing here is for sale.</p>
</main>
</body>
</html>
`;
