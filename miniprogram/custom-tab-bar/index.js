const { tabsFor } = require('../utils/navigation');

Component({
  data: { items: [], route: '' },
  methods: {
    sync(profile, route) {
      this.setData({ items: tabsFor(profile), route: route || '' });
    },
    onSelect(event) {
      const item = this.data.items[Number(event.currentTarget.dataset.index)];
      if (item) wx.switchTab({ url: '/' + item.pagePath });
    }
  }
});
